# Game-aware route policy

The Windows client resolves routing policy from the exact executable paths the
user selected for split tunnelling. This decision remains local; installed-app
inventory is not uploaded to the control plane.

- Competitive shooters reserve three independent Iran entry paths by default.
- Resilient online games reserve three paths.
- Unknown games and normal applications use a bounded two-path profile.
- Users can explicitly choose two through five paths; manual selection remains
  validated and retains the detected workload label.

The existing adaptive multipath transport sends normal traffic over the active
path and temporarily replicates during startup or stale-path detection. The
The selected egress gateway and Windows client deduplicate authenticated frames.

Executable classification is only a policy default. Claims about a particular
game or ISP require the existing field-validation reports.
