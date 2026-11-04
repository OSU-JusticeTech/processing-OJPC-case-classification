package com.ojpc.backend.service;

import com.ojpc.backend.model.enums.CourtDivision;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.util.Map;

import static java.util.Map.entry;

/** Synthetic examples only; production callers should build their own field maps. */
@Service
public class CourtFormDemoService {

    private final PdfFormService pdfFormService;

    public CourtFormDemoService(PdfFormService pdfFormService) {
        this.pdfFormService = pdfFormService;
    }

    public byte[] generate(CourtDivision court) throws IOException {
        try (var template = new ClassPathResource(templatePath(court)).getInputStream()) {
            return pdfFormService.fill(template, fieldValues(court));
        }
    }

    String templatePath(CourtDivision court) {
        return "pdf-templates/" + switch (court) {
            case HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION ->
                    "HamCo Common Pleas Sealing and Expungement Packet.pdf";
            case HAMILTON_COUNTY_MUNICIPAL_COURT_CRIMINAL_DIVISION ->
                    "HamCo Municipal Court Sealing Expungement.pdf";
        };
    }

    public Map<String, String> fieldValues(CourtDivision court) {
        return switch (court) {
            case HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION -> Map.ofEntries(
                    entry("v", "Alex Example"),
                    entry("Judge", "J. Sample"),
                    entry("CaseNumbers", "B-2000001"),
                    entry("Check Box1", "Yes"),
                    entry("Check Box2", "Off"),
                    entry("Full Name", "Alex Example"),
                    entry("Text3", "A. Example"),
                    entry("Address", "123 Example St"),
                    entry("City", "Cincinnati"),
                    entry("State", "OH"),
                    entry("ZIP", "45202"),
                    entry("If moving before hearing date please note new address", "N/A"),
                    entry("Date of Birth", "01/15/1990"),
                    entry("Social Security", "000-00-0000"),
                    entry("Phone", "513-555-0100"),
                    entry("List anyall cities in which you have lived since the age of 18 including locations of colleges schools military assignments employment locations etc",
                            "Cincinnati, OH; Dayton, OH"),
                    entry("Employment", "Example Co."),
                    entry("Current Place of Employment If not employed current sources of income", "N/A"),
                    entry("Email Address", "alex@example.invalid"),
                    entry("checkEmployment", "Yes"),
                    entry("checkHousing", "Yes"),
                    entry("checkEducation", "Off"),
                    entry("checkOther", "Yes"),
                    entry("fill_3", "Community participation"),
                    entry("Case NumberRow1", "B-2000001"),
                    entry("checkConviction", "Yes"),
                    entry("checkNotGuilty/Dismissal", "Off"),
                    entry("checkBailForfeiture", "Off"),
                    entry("fill_11", "06/15/2020"),
                    entry("fill_12", "Example charge (synthetic)"));
            case HAMILTON_COUNTY_MUNICIPAL_COURT_CRIMINAL_DIVISION -> Map.ofEntries(
                    entry("CASE NO", "C/20/CRB/00001"),
                    entry("JUDGE", "J. Sample"),
                    entry("undefined", "Alex Example"),
                    entry("Application to expunge a record of conviction or bail forfeiture pursuant to RC295332", "Off"),
                    entry("Application to seal a record of conviction or bail forfeiture pursuant to RC295332", "On"),
                    entry("Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333", "Off"),
                    entry("Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333", "Off"),
                    entry("Date of conviction_2", "06/15/2020"),
                    entry("Charges", "Example charge (synthetic)"),
                    entry("Address if moving before hearing date please note new address", "123 Example St"),
                    entry("City", "Cincinnati"),
                    entry("State", "OH"),
                    entry("Zip", "45202"),
                    entry("Phone", "513-555-0100"),
                    entry("DOB", "01/15/1990"),
                    entry("Social security number", "000-00-0000"),
                    entry("List any aliases maiden name andor legal name changes since the age of 18 1", "A. Example"),
                    entry("List any aliases maiden name andor legal name changes since the age of 18 2", "None additional"),
                    entry("assignments employment locations etc", "Cincinnati, OH; Dayton, OH"),
                    entry("Current place of employment", "Example Co."),
                    entry("If not employed current sources of income", "N/A"),
                    entry("Text2", "A. Counsel"),
                    entry("Text3", "0000000"),
                    entry("Text4", "1 Demo St"),
                    entry("Text5", "555-0101"));
        };
    }
}
