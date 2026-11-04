package com.ojpc.backend.model;

import java.util.UUID;

public class Employment {

    private UUID id;
    private UUID applicantId;
    private boolean employed;
    private String currentEmployer;
    private String incomeSourcesIfUnemployed;
}
