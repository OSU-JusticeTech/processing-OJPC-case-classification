package com.ojpc.backend.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PastOrPresent;
import jakarta.validation.constraints.Pattern;

import java.time.LocalDate;
import java.util.List;

public record MunicipalPdfRequest(
        @NotNull @Valid Client client,
        @NotNull @Valid CaseForm form) {

    public record Client(
            @NotBlank String fullName,
            @NotNull @PastOrPresent LocalDate dateOfBirth,
            @NotBlank @Pattern(regexp = "(?:\\d{9}|\\d{3}-\\d{2}-\\d{4})") String ssn,
            @NotBlank @Pattern(regexp = "[+\\d\\s().-]+") String phoneNumber,
            @Email String email,
            List<String> aliases,
            @NotEmpty List<@NotBlank String> residentialHistory,
            @NotNull @Valid Address address,
            @NotNull @Valid Employment employment) {
    }

    public record Address(
            @NotBlank String street,
            @NotBlank String city,
            @NotBlank @Pattern(regexp = "[A-Z]{2}") String state,
            @NotBlank @Pattern(regexp = "\\d{5}(?:-\\d{4})?") String zipCode,
            boolean movingBeforeHearing,
            String futureAddressNote) {
    }

    public record Employment(
            @NotNull Boolean isEmployed,
            String currentEmployer,
            String incomeSourcesIfUnemployed) {
    }

    public record CaseForm(
            @NotBlank String caseNumber,
            @NotBlank String judgeName,
            @NotBlank @Pattern(regexp = "EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE"
                    + "|SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE"
                    + "|EXPUNGE_RECORD_OF_NON_CONVICTION|SEAL_RECORD_OF_NON_CONVICTION") String applicationType,
            @NotNull @PastOrPresent LocalDate resultDate,
            @NotBlank String charges) {
    }
}
