---
title: Demo
tags: [markdown, preview]
---

# Demo

A paragraph with **bold**, *italic*, ==highlight==, ~~strike~~, `code` and a [link](full.md).

> [!TIP] Try it
> Press the mode switch in the toolbar.

> [!faq]- A folded callout
> With an answer inside.

## Tasks

- [x] Read Mode
- [ ] Edit Mode
  - [ ] nested

## Table

| Name | Value | Note |
| :--- | ---: | --- |
| one | 1 | `a` |
| two | 2 | **b** |

## Code

```python
def hello(name: str) -> str:
    return f"Hello, {name}!"  # a comment
```

## Diagram

```mermaid
flowchart LR
    A[Markdown] --> B{Mode}
    B -->|Read| C[HTML]
    B -->|Edit| D[CodeMirror]
```

## Math

Inline $e^{i\pi} + 1 = 0$ and display:

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

A footnote[^1] at the end.

[^1]: The footnote text.
