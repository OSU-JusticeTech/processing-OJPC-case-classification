package com.ojpc.backend.model;

import com.ojpc.backend.model.enums.ApplicationType;
import com.ojpc.backend.model.enums.CourtDivision;
import com.ojpc.backend.model.enums.PrimaryReason;
import com.ojpc.backend.model.enums.ResultType;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public class Case {

    private UUID id;
    private UUID applicantId;
    private CourtDivision courtDivision;
    private String caseNumber;
    private String judgeName;
    private List<String> charges;
    private ResultType resultType;
    private LocalDate resultDate;
    private ApplicationType applicationType;
    private PrimaryReason primaryReason;
    private String otherReasonExplanation;
}
