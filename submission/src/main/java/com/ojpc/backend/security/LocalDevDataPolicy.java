package com.ojpc.backend.security;

import com.ojpc.backend.dto.PdfGenerationRequest;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HexFormat;

/**
 * Dev data comes from signed local synthetic exports; Entra workflows are unaffected.
 * Refusals are 422, not 403: the browser app treats 403 as lost access, ends the
 * session and clears every draft, so a wrong file would lock the user out.
 */
public final class LocalDevDataPolicy {
    private static final String SIGNATURE_PREFIX = "OJPC-LOCAL-DEV:v1:";
    private final LocalDevSettings settings;
    public LocalDevDataPolicy(LocalDevSettings settings) { this.settings = settings; }

    public void checkPdf(PdfGenerationRequest request) {
        if (settings.enabled()) checkCaseNumber(request.form() == null ? null : request.form().path("caseNumber").asText(null));
    }

    public void checkCaseNumber(String value) {
        if (settings.enabled() && (value == null || !value.matches("SYN-[A-Za-z0-9-]+"))) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Local development accepts only SYN- synthetic case numbers.");
        }
    }

    public byte[] checkedUpload(byte[] input) {
        if (!settings.enabled()) return input;
        int position = eocd(input);
        if (position < 0) throw refusedUpload();
        int length = unsignedShort(input, position + 20);
        String comment = new String(input, position + 22, length, StandardCharsets.US_ASCII);
        if (!comment.matches(SIGNATURE_PREFIX + "[0-9a-f]{64}")) throw refusedUpload();
        byte[] original = Arrays.copyOf(input, position + 22);
        original[position + 20] = 0;
        original[position + 21] = 0;
        byte[] supplied = HexFormat.of().parseHex(comment.substring(SIGNATURE_PREFIX.length()));
        if (!MessageDigest.isEqual(hmac(original), supplied)) throw refusedUpload();
        return original;
    }

    public byte[] sign(byte[] original) {
        if (!settings.enabled()) throw new IllegalStateException("Local dev mode is disabled.");
        int position = eocd(original);
        if (position < 0 || unsignedShort(original, position + 20) != 0) {
            throw new IllegalArgumentException("Synthetic workbook must have an empty ZIP comment.");
        }
        byte[] comment = (SIGNATURE_PREFIX + HexFormat.of().formatHex(hmac(original))).getBytes(StandardCharsets.US_ASCII);
        byte[] signed = Arrays.copyOf(original, original.length + comment.length);
        signed[position + 20] = (byte) comment.length;
        signed[position + 21] = (byte) (comment.length >> 8);
        System.arraycopy(comment, 0, signed, original.length, comment.length);
        return signed;
    }

    public byte[] sample() throws IOException {
        try (var workbook = new XSSFWorkbook(); var output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("Synthetic CHS");
            cells(sheet.createRow(0), "Client name:", "Alex Synthetic", "Client DOB:", "1990-01-02");
            cells(sheet.createRow(1), "Aliases:", "Synthetic Example");
            cells(sheet.createRow(3), "Court", "Case number", "Charge", "Degree", "Restitution owed?", "Money owed?",
                    "Conviction Date", "Sentence", "Final Discharge Date", "Judge", "Eligible?", "Notes");
            cells(sheet.createRow(4), "HamCo CP", "SYN-CP-001", "Synthetic example charge", "F5", "No", "No",
                    "2020-01-02", "Synthetic completed sentence", "2021-01-02", "", "Yes, seal", "LOCAL DEV: SYNTHETIC ONLY");
            cells(sheet.createRow(5), "HamCo Muni", "SYN-MUNI-001", "Synthetic example charge", "M1", "No", "No",
                    "2020-01-02", "Synthetic completed sentence", "2021-01-02", "", "Yes, seal", "LOCAL DEV: SYNTHETIC ONLY");
            workbook.write(output);
            return sign(output.toByteArray());
        }
    }

    private static void cells(org.apache.poi.ss.usermodel.Row row, String... values) {
        for (int index = 0; index < values.length; index++) row.createCell(index).setCellValue(values[index]);
    }

    private byte[] hmac(byte[] bytes) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(settings.signingKey(), "HmacSHA256"));
            return mac.doFinal(bytes);
        } catch (GeneralSecurityException exception) { throw new IllegalStateException(exception); }
    }

    private static int eocd(byte[] bytes) {
        for (int index = bytes.length - 22; index >= Math.max(0, bytes.length - 22 - 65535); index--) {
            if (bytes[index] == 0x50 && bytes[index + 1] == 0x4b && bytes[index + 2] == 0x05 && bytes[index + 3] == 0x06
                    && index + 22 + unsignedShort(bytes, index + 20) == bytes.length) return index;
        }
        return -1;
    }

    private static int unsignedShort(byte[] bytes, int index) { return (bytes[index] & 255) | ((bytes[index + 1] & 255) << 8); }
    private static ResponseStatusException refusedUpload() {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Developer Mode accepts only a synthetic spreadsheet downloaded from this run. Use Download synthetic CHS spreadsheet, then upload that file unchanged.");
    }
}
