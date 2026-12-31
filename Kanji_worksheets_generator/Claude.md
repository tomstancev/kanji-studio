Kanji Practice Worksheet Generator

Create an application that automatically generates printable Japanese kanji practice worksheets using two provided reference files.

1. Reference Files

File1.pdf : Use as the visual and structural reference. Closely reproduce its layout, formatting, and writing practice structure.

File2.pdf: Use as the base worksheet template. Preserve its original structure and adapt it automatically.

2. Kanji Input

Allow users to enter four pairs of kanji (1–2 characters per pair).

Example:

Pair 1: 日・月

Pair 2: 火・水

Pair 3: 木・金

Pair 4: 土・山

Include all eight kanji in the appropriate worksheet sections.

3. Example Difficulty

Add a difficulty selector to the UI:

Easy (N5): Basic vocabulary and simple sentences.

Intermediate (N4–N3): More varied vocabulary and moderately complex sentences.

Advanced (N2–N1): Complex vocabulary and natural Japanese sentences.

Requirements:

Easy is the default.

Generate relevant examples for all eight kanji.

Include Japanese words/sentences, furigana, and English translations.

Automatically update the preview and PDF when difficulty changes.

4. Worksheet Generation

Automatically generate the complete worksheet using the provided template.

Preserve the original reference design.

Include all eight kanji in the appropriate sections.

Provide sufficient handwriting practice space.

Maintain consistent spacing, alignment, and proportions.

Ensure correct Japanese character rendering.

Avoid requiring manual editing.

5. Exact Printing Dimensions — Critical

Every individual kanji writing cell must measure exactly 10 × 10 mm when printed.

Use precise physical dimensions in the PDF.

Preserve cell dimensions regardless of screen resolution or preview scaling.

Use standard A4 paper dimensions.

Include appropriate margins.

Prevent unintended scaling or resizing.

Verify the actual cell dimensions in the exported PDF.

The PDF must be designed for printing at 100% / Actual Size.

6. User Interface

Create a simple, intuitive interface that allows users to:

Enter and edit all four kanji pairs.

Select the example difficulty.

Preview the generated worksheet.

Automatically regenerate the preview when inputs change.

Export and download the finished PDF.

7. Final Acceptance Criteria

Prioritize reproducing the provided reference files rather than inventing a new design.

The exported PDF must:

Preserve the original worksheet structure and proportions.

Display Japanese characters and furigana correctly.

Include all eight kanji and their examples.

Maintain physically accurate 10 × 10 mm writing cells.

Print correctly on A4 paper at 100% / Actual Size.

Most important: Verify the physical dimensions in the exported PDF, not just in the application preview.
