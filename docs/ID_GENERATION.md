# Adaptive Hash-Based ID Generation

## Goal

Generate short, readable IDs that remain unique as the database grows, without requiring a centralized counter. IDs should be unique **within each entity type**, and therefore globally unique once the entity prefix is included.

## ID Formats

Each entity type has a fixed prefix followed by a dash and a base-36 hash segment:

- Issues: `is-xxxx`
- Epics: `ep-xxxx`
- Labels: `lb-xxxx`
- Acceptance Criteria: `ac-xxxx`
- Notes: `nt-xxxx`

The hash segment uses lowercase letters and digits: `[a-z0-9]` (36 characters).

**Important rule:** The same hash segment may appear under different prefixes (e.g., `is-a1b2` and `nt-a1b2`) and is allowed. Uniqueness is enforced **per entity type**.

## Key Idea: Adaptive Hash Length

The hash segment length automatically grows as the count of entities of a given type increases.

- Small collections → shorter IDs
- Large collections → longer IDs to reduce collisions (retries)

### Defaults

- `max_collision_prob`: **0.50** (50%)
- `min_hash_length`: **4**

## How Length Is Chosen

For each entity type, we look at how many rows already exist for that type (`n`), then choose the **smallest hash length** `L` such that the estimated chance of _any collision ever happening among those `n` IDs_ is at most `max_collision_prob`.

We only need one piece of math to estimate “chance of any collision”:

- `N = 36^L` (how many possible hashes exist at length `L`)
- Collision risk estimate (birthday paradox approximation):
  - `P(any collision) ≈ 1 - exp(-(n^2)/(2N))`

Decision rule (per entity type):

- Start at `L = min_hash_length`
- While `P(any collision) > max_collision_prob`, increment `L`
- Use the resulting `L` as the **base length** for generating a new ID for that entity type

> Practical meaning: 50% is a _tuning knob_ that trades off shorter IDs vs. how often we might need to retry due to collisions.

## Generating an ID (Collision-Safe)

Even with a “50% collision probability” threshold, the system never stores duplicate IDs.  
If a generated candidate already exists, a new one is generated.

### Algorithm (per create)

Inputs: `entity_type`

1. Determine `base_length` using the adaptive length rule for this `entity_type`.
2. Generate a candidate hash segment:
   - Generate cryptographically secure random bytes.
   - Convert the result to base-36 (`[a-z0-9]`).
   - Take the first `L` characters.
3. Candidate ID = `<prefix>-<hash_segment>`.
4. Check if the candidate ID already exists **for that entity type**.
   - If not, insert and return.
   - If yes (collision), generate a new random candidate and retry.

### Retry Policy

Collisions are handled by retrying with a new random candidate.

- Try up to **10 random candidates** at `base_length`
- If collisions continue, increase length to **base_length + 1** and try **10 more**
- If collisions continue, increase length to **base_length + 2** and try **10 more**

Total attempts: **30**
