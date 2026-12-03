
package com.ojpc.backend.model;

import java.time.LocalDate;
import java.util.UUID;

public class SubmissionMetadata {

    private UUID id;
    private UUID applicantId;
    private String signatureDataUri;
    private LocalDate dateSigned;
}
