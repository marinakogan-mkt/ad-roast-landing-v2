# After creative rules (Marina, voice 23 Dec 2026, Kanopy Security)

Apply to every generator or hand edit that produces an After ad image (teardowns, fix kit After, Design sessions):

1. The CTA is CENTERED horizontally in its bar (and its text is centered inside the button, both axes).
2. Same style as the REAL CTA of that company's Before ad: shape, color, typeface, border. Never a pink or any other invented color, never a second button.
3. The button text is EXACTLY fix_kit.button_cta of the roast.
4. The headline and the copy inside the image stay inside the frame and never overlap the CTA.
5. Fixes must be precise: change only what the roast flagged, keep the rest pixel for pixel.

Check: `python3 scripts/check_after_cta.py <after-image>...` (exit 1 when the button is off-center by more than 2% of the width, or its text is off-center in the button).
Kanopy Security, 23 Dec 2026: before 10.5 px off-center and text 19.5 px high in the button (FAIL); fixed image 1.5 px and 0.5 px (PASS).
