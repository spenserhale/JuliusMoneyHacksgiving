# Los Angeles line items, 2026

Source: [Randall Wealth Management Group, Cost of Living in Los Angeles](https://randallwealthgroup.com/cost-of-living-in-la), updated 13 February 2026. Each dollar below is a figure that page states as an average, not the midpoint of a range we calculated.

The page says a single person in Los Angeles spends $4,200 to $8,500 a month, with an average around $6,000. Housing location is most of that spread. A couple averages about $8,800. A family of four averages about $11,500. Childcare of $1,500 to $2,500 per child per month is outside those basics.

## Averages the page states

| Category | Average | Published range |
| --- | ---: | --- |
| Long Beach studio | $1,800 | $1,400–$2,400 |
| Long Beach one-bedroom | $2,100 | $1,700–$2,800 |
| Downtown LA studio | $2,300 | $1,800–$3,200 |
| Hollywood one-bedroom | $2,600 | $2,000–$3,500 |
| Santa Monica studio | $2,700 | $2,100–$3,600 |
| Pasadena two-bedroom | $3,200 | $2,500–$4,200 |
| Electricity | $125 | $80–$200 |
| Natural gas | $45 | $25–$80 |
| Water and trash | $75 | $50–$110 |
| Internet | $75 | $50–$120 |
| Mobile phone, per line | $65 | $40–$100 |
| Groceries, one person | $390 | $260–$610 |
| Groceries, couple | $695 | $480–$1,040 |
| Groceries, family of four | $1,130 | $780–$1,650 |
| Car payment | $450 | $0–$800 |
| Auto insurance | $250 | $150–$450 |
| Gasoline | $280 | $180–$400 |
| Car maintenance | $100 | $50–$200 |
| Parking | $150 | $0–$400 |
| Metro monthly pass | $105 | LA Metro fare |
| Individual health insurance | $550 | $350–$850 |
| Family health insurance | $1,400 | $900–$2,200 |

Gasoline on that page is tied to pump prices of $4.00 to $5.00 a gallon. The later EIA weekly price is $5.888 (week of 26 October 2026). This note keeps the page's $280 monthly average rather than rescaling it.

Parking starts at $0 because many apartments include it. The Metro pass is an alternative to the car lines, not an extra line on top of them. Dining is described per meal ($12–$18 fast food, about $25 casual, about $100 for two at mid-range) and is not given as a monthly average.

Los Angeles County median gross rent in the Census 2020–2024 estimates is $1,954, and Zillow's typical Los Angeles rent in September 2026 was $2,772. Those are county and city asking pictures. They are not the housing line in the custom file.

## Custom budget

[fixtures/budget-custom-los-angeles.json](../../fixtures/budget-custom-los-angeles.json) is one household: a single adult, a Long Beach one-bedroom at the stated $2,100 average, one car, one phone line, and an individual health plan. Parking and transit are left out so the car lines are not stacked on a second way of getting around.

| Category | Monthly |
| --- | ---: |
| Housing | $2,100 |
| Electricity | $125 |
| Natural gas | $45 |
| Water and trash | $75 |
| Internet | $75 |
| Phone | $65 |
| Groceries | $390 |
| Car payment | $450 |
| Auto insurance | $250 |
| Gasoline | $280 |
| Car maintenance | $100 |
| Healthcare | $550 |
| Total | $4,505 |

$4,505 is the sum of those stated averages. It is lower than the page's $6,000 single-person average, which covers more expensive neighborhoods and some costs this file leaves out.
