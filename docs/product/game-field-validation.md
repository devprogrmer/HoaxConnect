# PUBG and Warzone field validation

Option 5 cannot be completed by CI because GitHub runners do not provide an
Iran ISP, a live game account, anti-cheat, or an actual match. HoaxConnect now
collects the required evidence inside the packaged Windows client and refuses
to pass incomplete runs.

## Required campaign

Run four tests between 18:00 and 24:00 Iran time:

| Game | ISP | Minimum |
|---|---|---:|
| PUBG | Iran ISP A | 30 minutes |
| PUBG | Iran ISP B | 30 minutes |
| Warzone | Iran ISP A | 30 minutes |
| Warzone | Iran ISP B | 30 minutes |

The two ISP names and measured public IPs must be different and should use independent access paths,
for example FTTH and 4G/5G rather than two Wi-Fi names behind one connection.

## Run procedure

1. Install HoaxConnect 0.5.0 on Windows 10 or 11 and connect with two paths.
2. Add the game executable to selected-app routing.
3. Open **Game Test → Option 5 Field Evidence**, select the game, enter the
   real ISP name/access type, and start recording.
4. Join and actively play a match for at least 30 minutes. Do not leave the
   lobby running as a substitute for match traffic.
5. Finish and validate. Reports are stored under the current user's
   `HoaxConnect/field-validation` application-data directory.
6. Validate all four reports together:

```powershell
node scripts/validate-game-field-reports.cjs report1.json report2.json report3.json report4.json
```

## Per-run gates

- at least 30 minutes and 60 timestamped samples;
- VPN connected for at least 99% of samples;
- expected game process present for at least 95%;
- game endpoint visible for at least 90%, with no detection gap over 45 seconds;
- run starts during Iran peak hours;
- when at least 20 quality samples are measurable, p95 loss is at most 5% and
  p95 jitter is at most 35 ms. ICMP-blocking game servers are evaluated through
  endpoint continuity instead of invented ping values.

Every report includes a SHA-256 content checksum. This is not cryptographic
attestation and is not a claim that CI played the game. Public release remains blocked until all four
physical reports pass and are reviewed.
