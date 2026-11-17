package com.ojpc.backend.controller;

import com.ojpc.backend.dto.UploadResponse;
import com.ojpc.backend.service.ChsSpreadsheetParser;
import com.ojpc.backend.security.LocalDevDataPolicy;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.bind.annotation.RequestPart;

import java.io.IOException;

@RestController
@RequestMapping("/api")
public class SpreadsheetUploadController {

    private final ChsSpreadsheetParser parser;
    private final LocalDevDataPolicy dataPolicy;

    public SpreadsheetUploadController(ChsSpreadsheetParser parser, LocalDevDataPolicy dataPolicy) {
        this.parser = parser;
        this.dataPolicy = dataPolicy;
    }

    @PostMapping(path = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public UploadResponse upload(@RequestPart("file") MultipartFile file) {
        if (file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The uploaded spreadsheet is empty.");
        }
        String filename = file.getOriginalFilename();
        if (filename == null || !filename.toLowerCase(java.util.Locale.ROOT).endsWith(".xlsx")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Upload a CHS Excel workbook with an .xlsx extension.");
        }

        try {
            return parser.parse(new java.io.ByteArrayInputStream(dataPolicy.checkedUpload(file.getBytes())));
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage(), exception);
        } catch (IOException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not read the uploaded Excel workbook.", exception);
        }
    }
}
