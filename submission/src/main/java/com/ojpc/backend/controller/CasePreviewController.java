package com.ojpc.backend.controller;

import com.ojpc.backend.dto.CaseRequest;
import com.ojpc.backend.security.LocalDevDataPolicy;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Profile("dev")
@RestController
@RequestMapping("/api/cases")
public class CasePreviewController {
    private final LocalDevDataPolicy dataPolicy;
    public CasePreviewController(LocalDevDataPolicy dataPolicy) { this.dataPolicy = dataPolicy; }

    @PostMapping("/preview")
    public CaseRequest preview(@RequestBody CaseRequest request) {
        dataPolicy.checkCaseNumber(request.getCaseNumber());
        return request;
    }
}
