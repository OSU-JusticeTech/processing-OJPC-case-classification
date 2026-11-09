package com.ojpc.backend.service;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.form.PDCheckBox;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

@Service
public class PdfFormService {

    private static final Pattern FONT_SIZE = Pattern.compile("/(\\S+)\\s+([-+]?(?:\\d*\\.)?\\d+)\\s+Tf");

    /**
     * Fills text fields and checkboxes using their exact, fully qualified PDF names.
     * Checkbox values must be the template's export value (e.g. Yes or On), or Off.
     * Fixed text too tall or wide for a widget is automatically sized. Omitted fields
     * are preserved, and the returned PDF remains editable.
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
                    // Preserve the font/color, but fit the printed appearance to the widget.
                    // Stored field values alone do not reveal text clipped by a fixed font size.
                    String appearance = textField.getDefaultAppearance();
                    if (appearance != null) {
                        var fontSize = FONT_SIZE.matcher(appearance);
                        if (fontSize.find()) {
                            float points = Float.parseFloat(fontSize.group(2));
                            float width = 0;
                            if (points > 0 && form.getDefaultResources() != null) {
                                var font = form.getDefaultResources().getFont(COSName.getPDFName(fontSize.group(1)));
                                if (font != null) {
                                    try {
                                        for (String line : value.split("\\R", -1)) {
                                            width = Math.max(width, font.getStringWidth(line) * points / 1000);
                                        }
                                    } catch (IllegalArgumentException exception) {
                                        throw new IllegalArgumentException("Could not fill PDF field: " + name, exception);
                                    }
                                }
                            }
                            final float textWidth = width;
                            boolean needsFitting = points > 0 && textField.getWidgets().stream()
                                    .anyMatch(widget -> widget.getRectangle() != null
                                            && (widget.getRectangle().getHeight() < points + 4
                                            || widget.getRectangle().getWidth() < textWidth + 4));
                            if (needsFitting) {
                                textField.setDefaultAppearance(fontSize.replaceFirst("/$1 0 Tf"));
                            }
                        }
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
}
