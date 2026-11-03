package com.ojpc.backend.controller;

import com.ojpc.backend.model.enums.CourtDivision;
import com.ojpc.backend.service.CourtFormDemoService;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;

@Profile("dev")
@RestController
@RequestMapping("/api/pdf-demo")
public class PdfDemoController {

    private final CourtFormDemoService demoService;

    public PdfDemoController(CourtFormDemoService demoService) {
        this.demoService = demoService;
    }

    @GetMapping(value = "/common-pleas", produces = MediaType.APPLICATION_PDF_VALUE)
    public ResponseEntity<byte[]> commonPleas() throws IOException {
        return download(CourtDivision.HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION,
                "common-pleas-synthetic-demo.pdf");
    }

    @GetMapping(value = "/municipal", produces = MediaType.APPLICATION_PDF_VALUE)
    public ResponseEntity<byte[]> municipal() throws IOException {
        return download(CourtDivision.HAMILTON_COUNTY_MUNICIPAL_COURT_CRIMINAL_DIVISION,
                "municipal-synthetic-demo.pdf");
    }

    private ResponseEntity<byte[]> download(CourtDivision court, String filename) throws IOException {
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_PDF)
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(filename).build().toString())
                .body(demoService.generate(court));
    }
}
