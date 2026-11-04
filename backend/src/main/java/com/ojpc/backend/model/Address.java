package com.ojpc.backend.model;

import java.util.UUID;

public class Address {

    private UUID id;
    private UUID applicantId;
    private String street;
    private String city;
    private String state;
    private String zipCode;
    private boolean movingBeforeHearing;
    private String futureAddressNote;
}
