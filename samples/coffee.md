---
title: Pour-over coffee
tags: [coffee, recipe, brewing]
servings: 1
---

# Pour-over coffee
A clean, bright cup in *four minutes*. Use **freshly ground** beans and keep the ratio near ==1 : 16==.

> [!TIP] Rinse the filter
> Hot water washes away the paper taste and warms the cup.

## What you need

- [x] Dripper and paper filter
- [x] 15 g of coffee, medium grind
- [ ] 240 g of water at 94 °C
- [ ] A scale with a timer

## The pour

| Step | Time | Water | What happens |
| :--- | ---: | ---: | :--- |
| Bloom | 0:00 | 45 g | Gas leaves the coffee |
| First pour | 0:40 | 120 g | Sweetness and body |
| Second pour | 1:30 | 240 g | A clean finish |

```mermaid
flowchart LR
    A[Grind] --> B[Bloom]
    B --> C[Pour]
    C --> D{Taste}
    D -->|Sour| E[Grind finer]
    D -->|Bitter| F[Grind coarser]
```

## How strong is it?

The extraction yield[^1] of a cup is

$$
E = \frac{m_{\text{cup}} \cdot \text{TDS}}{m_{\text{coffee}}} \times 100\%
$$

```python
def extraction(cup_g: float, tds: float, coffee_g: float) -> float:
    """Extraction yield, in percent."""
    return cup_g * tds / coffee_g  # 18-22 is a good cup
```

[^1]: The share of the coffee that ends up in the water.
