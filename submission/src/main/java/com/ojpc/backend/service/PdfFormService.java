package com.ojpc.backend.service;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDCheckBox;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.BreakIterator;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

@Service
public class PdfFormService {

    static final float DEFAULT_FONT_SIZE = 12f;
    static final float MIN_READABLE_FONT_SIZE = 8f;
    static final float SMALLEST_FONT_SIZE = 4f;
    private static final float SIZE_STEP = 0.25f;
    private static final float SIZE_ROUNDING = 10f; // tenths of a point

    static final float FONT_UNITS_PER_EM = 1000f;
    static final float MIN_PADDING = 1f;

    private static final float FALLBACK_CAP_HEIGHT = 0.75f;
    private static final float FALLBACK_DESCENT = 0.25f;
    private static final float FALLBACK_LINE_HEIGHT = 1.2f;

    private static final Pattern FONT_SIZE = Pattern.compile("/(\\S+)\\s+([-+]?(?:\\d*\\.)?\\d+)\\s+Tf");
    private static final Pattern LINE_BREAK = Pattern.compile("\\r\\n|\\n|\\r|\\u2028|\\u2029");

    /**
     * Fills text fields and checkboxes using their exact, fully qualified PDF names.
     * Checkbox values must be the template's export value (e.g. Yes or On), or Off.
     * Text prints at 12pt, shrinking (or wrapping, below 8pt) to fit its box.
     * Omitted fields are preserved, and the returned PDF remains editable.
     * Processing is in memory; the caller owns and closes the template stream.
     */
    public byte[] fill(InputStream template, Map<String, String> values) throws IOException {
        Objects.requireNonNull(template, "A PDF template is required.");
        Objects.requireNonNull(values, "A PDF field map is required.");

        try (PDDocument document = Loader.loadPDF(template.readAllBytes());
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var form = document.getDocumentCatalog().getAcroForm();
            if (form == null) {
                throw new IllegalArgumentException("The PDF template has no fillable form.");
            }
            // Generate appearances in PDFBox so printing does not depend on a viewer doing it.
            form.setNeedAppearances(false);
            for (var entry : values.entrySet()) {
                String name = entry.getKey();
                String value = entry.getValue();
                if (name == null || value == null) {
                    throw new IllegalArgumentException("PDF field names and values must not be null.");
                }
                PDField field = form.getField(name);
                if (field == null) {
                    throw new IllegalArgumentException("Unknown PDF field: " + name);
                }
                if (field.isReadOnly()) {
                    throw new IllegalArgumentException("PDF field is read-only: " + name);
                }
                if (field instanceof PDTextField textField) {
                    if (textField.getMaxLen() > 0 && value.length() > textField.getMaxLen()) {
                        throw new IllegalArgumentException("Value exceeds the maximum length for PDF field: " + name);
                    }
                    try {
                        fitToWidgets(form, textField, value);
                    } catch (IllegalArgumentException exception) {
                        throw new IllegalArgumentException("Could not fill PDF field: " + name, exception);
                    }
                } else if (field instanceof PDCheckBox checkBox) {
                    if (!"Off".equals(value) && !checkBox.getOnValues().contains(value)) {
                        throw new IllegalArgumentException("PDF checkbox '" + name + "' accepts Off or "
                                + checkBox.getOnValues());
                    }
                } else {
                    throw new IllegalArgumentException("Unsupported PDF field type for '" + name + "': "
                            + field.getClass().getSimpleName());
                }
                try {
                    field.setValue(value);
                } catch (IllegalArgumentException exception) {
                    throw new IllegalArgumentException("Could not fill PDF field: " + name, exception);
                }
            }
            document.save(output);
            return output.toByteArray();
        }
    }

    /** Replaces the template's size (fixed or auto) with the largest size, up to 12pt, that fits. */
    private void fitToWidgets(PDAcroForm form, PDTextField field, String value) throws IOException {
        String appearance = field.getDefaultAppearance();
        if (appearance == null || field.isComb()) {
            return;
        }
        var fontSelection = FONT_SIZE.matcher(appearance);
        if (!fontSelection.find() || form.getDefaultResources() == null) {
            return;
        }
        PDFont font = form.getDefaultResources().getFont(COSName.getPDFName(fontSelection.group(1)));
        if (font == null) {
            return;
        }
        var metrics = FontMetrics.of(font);

        float singleLine = DEFAULT_FONT_SIZE;
        float wrapped = DEFAULT_FONT_SIZE;
        for (PDAnnotationWidget widget : field.getWidgets()) {
            var box = Box.of(widget);
            if (box == null) {
                continue;
            }
            singleLine = Math.min(singleLine, singleLineSize(font, metrics, value, box));
            wrapped = Math.min(wrapped, wrappedSize(font, metrics, value, box));
        }

        float size;
        if (field.isMultiline()) {
            size = wrapped;
        } else if (singleLine < MIN_READABLE_FONT_SIZE && wrapped > singleLine && !hasLineBreak(value)) {
            field.setMultiline(true);
            size = wrapped;
        } else {
            size = singleLine;
        }
        size = Math.max(SMALLEST_FONT_SIZE, roundDown(size));
        field.setDefaultAppearance(fontSelection.replaceFirst("/$1 " + formatSize(size) + " Tf"));
    }

    // PDFBox centers single-line text on its cap height, so allow a descender above and below.
    private static float singleLineSize(PDFont font, FontMetrics metrics, String value, Box box) throws IOException {
        float widest = 0;
        for (String line : LINE_BREAK.split(value, -1)) {
            widest = Math.max(widest, font.getStringWidth(line) / FONT_UNITS_PER_EM);
        }
        float byWidth = widest > 0 ? box.contentWidth() / widest : DEFAULT_FONT_SIZE;
        float byHeight = box.clipHeight() / (metrics.capHeight() + 2 * metrics.descent());
        return Math.min(DEFAULT_FONT_SIZE, Math.min(byWidth, byHeight));
    }

    private static float wrappedSize(PDFont font, FontMetrics metrics, String value, Box box) throws IOException {
        for (float size = DEFAULT_FONT_SIZE; size >= SMALLEST_FONT_SIZE; size -= SIZE_STEP) {
            int lines = wrappedLineCount(font, value, size, box.contentWidth());
            if (lines > 0 && lines * metrics.lineHeight() * size + metrics.descent() * size <= box.contentHeight()) {
                return size;
            }
        }
        return SMALLEST_FONT_SIZE;
    }

    /** Wraps like PDFBox's PlainText; returns -1 if a single word is wider than the box. */
    static int wrappedLineCount(PDFont font, String value, float size, float width) throws IOException {
        float scale = size / FONT_UNITS_PER_EM;
        int lines = 0;
        for (String paragraph : LINE_BREAK.split(value.replace('\t', ' '), -1)) {
            lines++;
            var words = BreakIterator.getLineInstance();
            words.setText(paragraph);
            float lineWidth = 0;
            boolean lineHasWords = false;
            int start = words.first();
            for (int end = words.next(); end != BreakIterator.DONE; start = end, end = words.next()) {
                String word = paragraph.substring(start, end);
                float wordWidth = font.getStringWidth(word) * scale;
                float visibleWidth = font.getStringWidth(word.stripTrailing()) * scale;
                if (visibleWidth > width) {
                    return -1;
                }
                if (lineHasWords && lineWidth + visibleWidth > width) {
                    lines++;
                    lineWidth = 0;
                }
                lineWidth += wordWidth;
                lineHasWords = true;
            }
        }
        return lines;
    }

    private static boolean hasLineBreak(String value) {
        return LINE_BREAK.matcher(value).find();
    }

    private static float roundDown(float size) {
        return (float) Math.floor(size * SIZE_ROUNDING) / SIZE_ROUNDING;
    }

    private static String formatSize(float size) {
        return size == Math.rint(size) ? String.valueOf((int) size) : String.valueOf(size);
    }

    /** Per 1pt of font size. */
    private record FontMetrics(float capHeight, float descent, float lineHeight) {
        static FontMetrics of(PDFont font) throws IOException {
            float lineHeight = font.getBoundingBox().getHeight() / FONT_UNITS_PER_EM;
            var descriptor = font.getFontDescriptor();
            float capHeight = descriptor != null && descriptor.getCapHeight() > 0
                    ? descriptor.getCapHeight() / FONT_UNITS_PER_EM : FALLBACK_CAP_HEIGHT;
            float descent = descriptor != null && descriptor.getDescent() < 0
                    ? -descriptor.getDescent() / FONT_UNITS_PER_EM : FALLBACK_DESCENT;
            return new FontMetrics(capHeight, descent, lineHeight > 0 ? lineHeight : FALLBACK_LINE_HEIGHT);
        }
    }

    /** A widget's clip and content areas, padded the way PDFBox pads them. */
    private record Box(float width, float height, float padding) {
        static Box of(PDAnnotationWidget widget) {
            var rectangle = widget.getRectangle();
            if (rectangle == null) {
                return null;
            }
            var border = widget.getBorderStyle();
            float padding = Math.max(MIN_PADDING, border == null ? 0 : border.getWidth());
            return new Box(rectangle.getWidth(), rectangle.getHeight(), padding);
        }

        private float clipInset() {
            return padding;
        }

        private float contentInset() {
            return clipInset() + padding;
        }

        float clipHeight() {
            return height - 2 * clipInset();
        }

        float contentWidth() {
            return width - 2 * contentInset();
        }

        float contentHeight() {
            return height - 2 * contentInset();
        }
    }
}
