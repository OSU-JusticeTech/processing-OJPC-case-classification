package com.ojpc.backend.dto;

import jakarta.validation.constraints.NotNull;
import tools.jackson.databind.JsonNode;

public record PdfGenerationRequest(
        @NotNull CourtForm courtForm,
        @NotNull JsonNode client,
        @NotNull JsonNode form) {

    public enum CourtForm {
        COMMON_PLEAS,
        MUNICIPAL
    }
}
