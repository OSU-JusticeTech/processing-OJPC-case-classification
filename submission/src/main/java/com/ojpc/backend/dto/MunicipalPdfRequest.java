package com.ojpc.backend.dto;

import jakarta.validation.Valid;

import java.util.List;

// Every field is optional: blanks print blank and values print as typed, so a download is never blocked.
public record MunicipalPdfRequest(
        @Valid Client client,
        @Valid CaseForm form) {

    public record Client(
            String fullName,
            String dateOfBirth,
            String ssn,
            String phoneNumber,
            String email,
            List<String> aliases,
            List<String> residentialHistory,
            @Valid Address address,
            @Valid Employment employment) {
    }

    public record Address(
            String street,
            String city,
            String state,
            String zipCode,
            boolean movingBeforeHearing,
            String futureAddressNote) {
    }

    public record Employment(
            Boolean isEmployed,
            String currentEmployer,
            String incomeSourcesIfUnemployed) {
    }

    public record CaseForm(
            String caseNumber,
            String applicationType,
            String resultDate,
            String charges) {
    }
}
