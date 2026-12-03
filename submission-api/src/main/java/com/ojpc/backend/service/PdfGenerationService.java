package com.ojpc.backend.service;

import com.ojpc.backend.dto.CommonPleasPdfRequest;
import com.ojpc.backend.dto.MunicipalPdfRequest;
import com.ojpc.backend.dto.PdfGenerationRequest;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.util.Comparator;
import java.util.stream.Collectors;

@Service
public class PdfGenerationService {

    public record GeneratedPdf(String filename, byte[] content) {
    }

    private final ObjectMapper objectMapper;
    private final Validator validator;
    private final CommonPleasPdfService commonPleasPdfService;
    private final MunicipalPdfService municipalPdfService;

    public PdfGenerationService(
            ObjectMapper objectMapper,
            Validator validator,
            CommonPleasPdfService commonPleasPdfService,
            MunicipalPdfService municipalPdfService) {
        this.objectMapper = objectMapper;
        this.validator = validator;
        this.commonPleasPdfService = commonPleasPdfService;
        this.municipalPdfService = municipalPdfService;
    }

    public GeneratedPdf generate(PdfGenerationRequest request) throws IOException {
        if (request == null) {
            throw new IllegalArgumentException("A court, client, and case form are required.");
        }
        validate(request);
        return switch (request.courtForm()) {
            case COMMON_PLEAS -> {
                CommonPleasPdfRequest courtRequest = convert(request, CommonPleasPdfRequest.class);
                validate(courtRequest);
                yield new GeneratedPdf("common-pleas-application.pdf",
                        commonPleasPdfService.generate(courtRequest));
            }
            case MUNICIPAL -> {
                MunicipalPdfRequest courtRequest = convert(request, MunicipalPdfRequest.class);
                validate(courtRequest);
                yield new GeneratedPdf("municipal-application.pdf",
                        municipalPdfService.generate(courtRequest));
            }
        };
    }

    private <T> T convert(PdfGenerationRequest request, Class<T> targetType) {
        try {
            var body = objectMapper.createObjectNode();
            body.set("client", request.client());
            body.set("form", request.form());
            return objectMapper.treeToValue(body, targetType);
        } catch (JacksonException exception) {
            throw new IllegalArgumentException("The client or case form has an invalid format.", exception);
        }
    }

    private <T> void validate(T request) {
        var violations = validator.validate(request);
        if (!violations.isEmpty()) {
            String message = violations.stream()
                    .sorted(Comparator.comparing(violation -> violation.getPropertyPath().toString()))
                    .map(this::formatViolation)
                    .collect(Collectors.joining(" "));
            throw new IllegalArgumentException(message);
        }
    }

    private String formatViolation(ConstraintViolation<?> violation) {
        return violation.getPropertyPath() + ": " + violation.getMessage();
    }
}
