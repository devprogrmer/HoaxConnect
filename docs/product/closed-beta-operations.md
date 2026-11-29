# Closed beta operations

HoaxConnect uses a server-enforced closed-beta gate. A campaign cannot be
completed by editing the Admin UI state or by submitting a client-supplied user
identifier.

## Release criteria

- The cohort contains exactly the configured target of 10–20 active accounts.
- The campaign runs for at least seven complete 24-hour periods.
- Every enrolled member sends authenticated running-app reports on at least five
  distinct campaign days.
- A superadmin or admin explicitly starts and completes the campaign, and both
  transitions are written to the Admin audit log with a reason.

The existing signed device-report request supplies the check-in. The Backend
binds it to the access-token user, device and session; a client cannot claim a
different beta member. Multiple reports on one day increment the report count
but create only one daily participation record.

## Operator flow

1. Create 10–20 test accounts and confirm they can authenticate on their own
   Windows devices.
2. Open **Admin → Closed beta**, create a seven-day campaign and paste the exact
   account UUID cohort.
3. Start only after the target count is complete. The start time and end time
   are fixed by the Backend.
4. Monitor member and qualified-member counts. Do not backdate production data
   or mark missing days manually.
5. Investigate failures, crashes, tunnel loss and support reports during the
   campaign. Emergency stop remains available for containment.
6. After the full duration, completion unlocks only if every member has at least
   five distinct reporting days.

Passing this gate proves sustained client contact and controlled participation;
it does not replace the separate physical Iran/Turkey path and game-quality
release gates.
