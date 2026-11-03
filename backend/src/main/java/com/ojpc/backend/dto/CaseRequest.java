package com.ojpc.backend.dto;

import com.ojpc.backend.model.enums.ApplicationType;
import com.ojpc.backend.model.enums.CourtDivision;
import com.ojpc.backend.model.enums.PrimaryReason;
import com.ojpc.backend.model.enums.ResultType;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public class CaseRequest {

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

    public UUID getApplicantId() {
        return applicantId;
    }

    public void setApplicantId(UUID applicantId) {
        this.applicantId = applicantId;
    }

    public CourtDivision getCourtDivision() {
        return courtDivision;
    }

    public void setCourtDivision(CourtDivision courtDivision) {
        this.courtDivision = courtDivision;
    }

    public String getCaseNumber() {
        return caseNumber;
    }

    public void setCaseNumber(String caseNumber) {
        this.caseNumber = caseNumber;
    }

    public String getJudgeName() {
        return judgeName;
    }

    public void setJudgeName(String judgeName) {
        this.judgeName = judgeName;
    }

    public List<String> getCharges() {
        return charges;
    }

    public void setCharges(List<String> charges) {
        this.charges = charges;
    }

    public ResultType getResultType() {
        return resultType;
    }

    public void setResultType(ResultType resultType) {
        this.resultType = resultType;
    }

    public LocalDate getResultDate() {
        return resultDate;
    }

    public void setResultDate(LocalDate resultDate) {
        this.resultDate = resultDate;
    }

    public ApplicationType getApplicationType() {
        return applicationType;
    }

    public void setApplicationType(ApplicationType applicationType) {
        this.applicationType = applicationType;
    }

    public PrimaryReason getPrimaryReason() {
        return primaryReason;
    }

    public void setPrimaryReason(PrimaryReason primaryReason) {
        this.primaryReason = primaryReason;
    }

    public String getOtherReasonExplanation() {
        return otherReasonExplanation;
    }

    public void setOtherReasonExplanation(String otherReasonExplanation) {
        this.otherReasonExplanation = otherReasonExplanation;
    }
}
