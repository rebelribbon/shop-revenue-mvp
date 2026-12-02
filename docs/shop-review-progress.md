# Shop Revenue review implementation

This tracks the full review against the existing production app. A recommendation is not considered delivered just because it appears here.

| Area | Implementation status |
| --- | --- |
| Categorized Settings | Live before this review batch |
| Native money tools, contextual links, approval wording, shop dates | Live in PR #127 |
| Combined customer / vehicle / RO check-in | Implemented; release checks pending |
| Full / Quick / diagnosis-only inspections | Implemented; release checks pending |
| Background multi-photo uploads and inline validation | Implemented; release checks pending |
| Explicit customer Approve all with signature still required | Implemented; release checks pending |
| Card-free trial | Waiting on owner's choice; existing card requirement retained |
| Customer / vehicle CSV import | Implemented with preview, matching, atomic save and owner permissions; release checks pending |
| Technician time clock | Surfaced in Automotive; uses existing time ledger, assigned-job permissions and one active clock; release checks pending |
| Canned findings and hold reasons | Remaining |
| Owner financial answers and follow-up priorities | Implemented from invoice/payment/expense ledgers and due workflow tasks; release checks pending |
| Native page migration and job read model | Remaining; preserve approved design and existing event history |
| Trusted device sessions with owner step-up | Remaining; requires session/security implementation |
| Deposits, booking requests, reviews and weekly summary | Existing functional pages surfaced in categorized Settings; no automatic sending enabled |
| Parts markup, available booking slots and branding | Remaining |
| QuickBooks | Requires an actual OAuth integration and owner connection; no placeholder connection claimed |
| Paid texting | Previously removed from scope; remains excluded |
| Repository / database hardening | Remaining verification; do not drop extensions without checking dependencies |

A forward-only migration grants UPDATE on inspection_media_requirements only. It requires the existing production backup/migration gate; the release health probe checks that privilege. No existing dependency, subscription, messaging service or hosting purchase is authorized by this document. Commercial-launch evidence remains separate from the existing early-access deployment.
