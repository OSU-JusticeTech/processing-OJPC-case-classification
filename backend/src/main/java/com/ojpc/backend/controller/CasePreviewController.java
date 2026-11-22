package com.ojpc.backend.controller;

import com.ojpc.backend.dto.CaseRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Profile("dev")
@RestController
@RequestMapping("/api/cases")
public class CasePreviewController {

    @PostMapping("/preview")
    public CaseRequest preview(@RequestBody CaseRequest request) {
        return request;
    }
}
