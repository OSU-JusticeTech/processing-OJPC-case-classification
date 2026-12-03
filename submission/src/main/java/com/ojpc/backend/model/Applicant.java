package com.ojpc.backend.model;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public class Applicant {

    private UUID id;
    private String firstName;
    private String lastName;
    private LocalDate dateOfBirth;
    private String ssn;
    private String phoneNumber;
    private List<String> aliases;
    private List<String> residentialHistory;
    private LocalDate createdAt;
}
