package com.ojpc.backend.dto;

import com.ojpc.backend.model.enums.ResultType;

import java.util.List;

public record UploadResponse(
        Client client,
        List<ParsedCase> cases,
        List<String> warnings) {

    public record Client(
            String fullName,
            String dateOfBirth,
            List<String> aliases) {
    }

    public record ParsedCase(
            String id,
            ResultType resultType,
            String court,
            String caseNumber,
            List<String> charges,
            List<String> degrees,
            String restitutionOwed,
            String moneyOwed,
            String convictionDate,
            String sentence,
            String finalDischargeDate,
            String judgeName,
            String disposition,
            String decisionDate,
            String eligibility,
            Boolean eligible,
            String notes) {
    }
}
