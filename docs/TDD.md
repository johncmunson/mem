# Test-Driven Development (TDD)

## Core Philosophy

Test-driven development focuses on verifying **observable system behavior through public interfaces**, rather than testing internal implementation details. Tests should remain valid even if the internal structure of the code changes completely. Effective tests function like **behavioral specifications**, clearly describing system capabilities (e.g., “user can checkout with valid cart”).

### Characteristics of Good Tests

- Exercise real code paths through **public APIs**.
- Validate **what the system does**, not how it is implemented.
- Remain stable during internal refactors.

### Characteristics of Bad Tests

- Depend on **internal implementation details**.
- Mock internal collaborators excessively or test private methods.
- Access system state through external means (e.g., database queries instead of public interfaces).
- Break during refactoring even when system behavior is unchanged.

## Anti-Pattern: Horizontal Slicing

A common mistake is writing **all tests first and then all implementation**. This is referred to as **horizontal slicing**.

Problems with horizontal slicing:

- Tests reflect **assumed behavior**, not real behavior discovered during development.
- Tests often validate **structure or signatures**, not user-visible functionality.
- Tests can pass even when behavior is broken.
- Developers commit to test structure before understanding implementation.

### Correct Approach: Vertical Slices

TDD should proceed in **small vertical cycles** (also called tracer bullets):

```
RED → GREEN
test1 → impl1
test2 → impl2
test3 → impl3
```

Each cycle introduces one test and the minimal code needed to pass it.

## TDD Workflow

### 1. Planning

Before writing code:

- Confirm required **interface changes** with the user.
- Decide which **behaviors to test**, prioritizing critical ones.
- Identify opportunities for **deep modules** (simple interface, complex implementation).
- Design interfaces for **testability**.
- Document behaviors to test.
- Get approval on the plan.

Testing should focus on **critical paths and complex logic**, not exhaustive edge cases.

### 2. Tracer Bullet

Create a first end-to-end cycle:

- **RED:** Write one test verifying one behavior (it fails).
- **GREEN:** Implement minimal code so the test passes.

This proves the end-to-end development path works.

### 3. Incremental Loop

Repeat for each additional behavior:

- Write one failing test.
- Implement the minimal code required for it to pass.

Key rules:

- Add **one test at a time**.
- Write **only the code needed for the current test**.
- Avoid anticipating future requirements.
- Focus tests on **observable behavior**.

### 4. Refactor

After tests pass:

- Remove duplication.
- Improve module structure.
- Move complexity behind simpler interfaces.
- Apply design principles where appropriate.
- Run tests after each refactoring step.

Refactoring must **never occur while tests are failing** (i.e., not during the RED phase).

## Cycle Checklist

For each TDD iteration ensure:

- The test verifies **behavior**, not implementation.
- It uses **public interfaces only**.
- It would survive **internal refactoring**.
- The implementation is **minimal for the test**.
- No speculative features are introduced.
