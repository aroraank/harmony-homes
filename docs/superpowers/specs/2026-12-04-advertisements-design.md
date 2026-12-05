# Local advertisements — design note (4 Dec 2026)

## Intent
Let local businesses advertise to society members. All ad money goes to the society fund. A member who brings
an advertiser earns a commission (default 20%), adjusted in their monthly payment or left with the society.

## Approaches considered (advertiser access)
- **Own non-member login with preview and view counts (chosen):** same pattern as gate logins; no society data.
- Preview only, no login: least work, but the advertiser cannot check for themselves.
- Demo copy of Home with dummy data: more to build and keep current.

## Behaviour
- Home shows the ad box near the top; live ads rotate (default 6 s), a different one first on each app open.
  With no live ad it shows "To advertise here, contact admin" with name and number.
- A new ad pops up once per member, at most one per app open, only on Home and only after other pop-ups are gone
  and no guest vehicle is waiting.
- Per ad: start/end date, optional daily time window, frequency 1x/2x/3x, pop-up on/off, "show pop-up again".
- Categories: ration, daily-use, electrician, plumber, carpenter, builder, bank, credit card, other.

## Money (builder's call)
No new money logic. The fee is booked once with the existing `record_adjustment`. Commission is adjusted with the
existing expense and payment screens, then marked settled. The ledger rules are unchanged.

## Safety
Additive migration; ad tables are reachable only through RPCs; view-as sessions cannot write; if the migration is
missing, Home simply shows no ad box.

## Non-goals
Online ad payment, automatic dues deduction, push notifications for ads, advertisers editing their own ads.
