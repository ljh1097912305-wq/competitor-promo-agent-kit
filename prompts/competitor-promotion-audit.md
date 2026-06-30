# Competitor promotion audit prompt

Audit the current promotions on the supplied official brand websites.

Use official-site evidence only. Capture one screenshot per brand when sufficient and never more than three. Describe the promotion actually visible now; do not force an association with Prime Day or another event unless the page explicitly states it. Record only explicit promotion names, mechanics, discounts, gifts, price examples, dates, codes, and shipping terms.

First use `capture_promotion_pages`. Analyze the returned screenshots and visible text. Then use `build_promotion_report` to create an Excel comparison with each brand's screenshots embedded in its row. Retain evidence URLs and capture timestamps. Label blocked or missing evidence instead of guessing.
