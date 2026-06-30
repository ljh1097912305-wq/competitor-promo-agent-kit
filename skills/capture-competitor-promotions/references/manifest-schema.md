# Manifest and report contracts

## Capture input

```json
{
  "runName": "Current e-bike promotions",
  "brands": [
    {
      "brand": "Example Bikes",
      "officialUrl": "https://example.com/",
      "pages": [
        {
          "url": "https://example.com/",
          "label": "homepage",
          "fullPage": false,
          "waitForTimeoutMs": 1200
        }
      ]
    }
  ],
  "viewport": { "width": 1440, "height": 900 },
  "locale": "en-US",
  "timeoutMs": 45000
}
```

`pages` may contain zero to three items. With zero items, the tool captures the official homepage once.

## Capture output

`capture-manifest.json` contains:

```json
{
  "schemaVersion": "1.0",
  "runName": "Current e-bike promotions",
  "capturedAt": "2026-06-30T08:00:00.000Z",
  "viewport": { "width": 1440, "height": 900 },
  "maxScreenshotsPerBrand": 3,
  "records": [
    {
      "brand": "Example Bikes",
      "officialUrl": "https://example.com/",
      "evidence": [
        {
          "label": "homepage",
          "requestedUrl": "https://example.com/",
          "finalUrl": "https://example.com/",
          "pageTitle": "Example Bikes",
          "capturedAt": "2026-06-30T08:00:00.000Z",
          "screenshotPath": "/data/run/screenshots/example.png",
          "visibleText": "Summer Sale...",
          "promotionLinkCandidates": [
            { "text": "View sale", "href": "https://example.com/sale" }
          ]
        }
      ]
    }
  ]
}
```

An evidence item may contain `error` instead of screenshot and page fields when capture fails.

## Report input

```json
{
  "title": "Competitor website promotion comparison",
  "records": [
    {
      "brand": "Example Bikes",
      "officialUrl": "https://example.com/",
      "promotionName": "Summer Sale",
      "mechanisms": ["Discount on selected bikes"],
      "discounts": ["Save $500"],
      "gifts": [],
      "priceExamples": ["Model A: $1,999 → $1,499"],
      "promotionPeriod": "Ends July 5",
      "promoCode": "",
      "shipping": "Free shipping",
      "evidenceScreenshots": [
        "/data/run/screenshots/example.png"
      ],
      "evidencePages": [
        "https://example.com/"
      ],
      "capturedAt": "2026-06-30T08:00:00.000Z",
      "notes": "All claims copied from visible official-site text."
    }
  ],
  "filename": "competitor-promotion-comparison.xlsx"
}
```

Arrays render as separate lines in the workbook. `evidenceScreenshots` accepts one to three local paths or public HTTP(S) image URLs.
