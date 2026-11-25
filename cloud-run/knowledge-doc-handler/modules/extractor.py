# ---------------------------------------------------------------------------
# extractor.py
# ---------------------------------------------------------------------------
# File-content extraction for the supported document types:
#   .md / .txt — decoded as UTF-8 plain text
#   .csv       — parsed and rendered as a tab-separated text table
#   .xlsx      — every sheet is extracted row-by-row as tab-separated text
#   .pdf       — text extracted page-by-page via pypdf
#   .docx      — paragraphs + table cells via python-docx (OOXML only; legacy
#                binary .doc is rejected at upload and never reaches here)
#   .pptx      — slide shapes, tables, and notes via python-pptx (OOXML only;
#                legacy binary .ppt is rejected at upload and never reaches here)
#
# Images (.png/.jpg/.jpeg/.webp/.gif) and .pdf are NOT handled here — they are
# read natively by Gemini (see gemini_extractor.run_knowledge_extraction_from_
# image / _from_pdf), so extract_text() is never called for them.
#
# The output of every extractor is a single UTF-8 string that is passed
# directly to the Gemini extraction and summarisation calls.
# ---------------------------------------------------------------------------

import csv
import io
import os


def get_file_extension(file_path: str) -> str:
    """
    Extract the lowercase file extension from a full path or bare filename.

    Args:
        file_path: e.g. '/knowledge-chunks/UUID/TIMESTAMP/input/Doctor_List.xlsx'

    Returns:
        Lowercase extension including the dot, e.g. '.xlsx'.
        Returns '' if the filename has no extension.
    """
    _, ext = os.path.splitext(file_path)
    return ext.lower()


def extract_text(file_bytes: bytes, file_extension: str) -> str:
    """
    Dispatch to the correct extractor based on the file extension.

    Args:
        file_bytes:     Raw bytes of the downloaded file.
        file_extension: Lowercase extension including dot, e.g. '.csv'.

    Returns:
        Plain text suitable for Gemini processing.

    Raises:
        ValueError if the extension is not in the supported set.
    """
    if file_extension in (".md", ".txt"):
        return _extract_plaintext(file_bytes)
    elif file_extension == ".csv":
        return _extract_csv(file_bytes)
    elif file_extension == ".xlsx":
        return _extract_xlsx(file_bytes)
    elif file_extension == ".pdf":
        return _extract_pdf(file_bytes)
    elif file_extension == ".docx":
        return _extract_docx(file_bytes)
    elif file_extension == ".pptx":
        return _extract_pptx(file_bytes)
    else:
        raise ValueError(
            f"Unsupported file type '{file_extension}'. "
            "Supported types: .md, .txt, .csv, .xlsx, .pdf, .docx, .pptx"
        )


# ---------------------------------------------------------------------------
# Private extractors
# ---------------------------------------------------------------------------

def _extract_plaintext(file_bytes: bytes) -> str:
    """
    Decode raw bytes as plain text.

    Tries UTF-8 first (the standard encoding for markdown and modern text files).
    Falls back to latin-1 for legacy Windows/ISO-8859-1 encoded files, which
    never raises a decode error because every byte is a valid latin-1 character.
    """
    try:
        return file_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return file_bytes.decode("latin-1")


def _extract_csv(file_bytes: bytes) -> str:
    """
    Parse a CSV file and return its content as a readable text table.

    Each row is rendered as a tab-separated line. This format is more
    natural for Gemini to reason about than raw comma-separated values
    because it avoids ambiguity with commas inside quoted fields.

    Empty files return an empty string rather than raising an error.
    """
    raw_text = _extract_plaintext(file_bytes)
    reader = csv.reader(io.StringIO(raw_text))
    rows = list(reader)

    if not rows:
        return ""

    # Join each row's cells with a tab; rows are separated by newlines
    lines = ["\t".join(cell for cell in row) for row in rows]
    return "\n".join(lines)


def _extract_xlsx(file_bytes: bytes) -> str:
    """
    Parse an Excel (.xlsx) file and return all sheet contents as plain text.

    Each sheet is prefixed with a header line (=== Sheet: <name> ===) followed
    by tab-separated rows. Sheets are separated by a blank line so Gemini can
    distinguish data from different sheets.

    openpyxl is imported lazily here — it's only needed for .xlsx files so we
    don't pay the import cost on every request that handles other file types.

    read_only=True  — streams rows without loading the full workbook into memory.
    data_only=True  — returns computed cell values instead of formula strings.
    """
    import openpyxl  # Lazy import — only needed for .xlsx processing

    workbook = openpyxl.load_workbook(
        io.BytesIO(file_bytes),
        read_only=True,
        data_only=True,
    )

    sections: list[str] = []

    for sheet_name in workbook.sheetnames:
        sheet = workbook[sheet_name]
        lines: list[str] = [f"=== Sheet: {sheet_name} ==="]

        for row in sheet.iter_rows(values_only=True):
            # Stringify each cell; replace None (empty cell) with an empty string
            cells = [str(cell) if cell is not None else "" for cell in row]

            # Skip rows where every cell is empty to reduce noise in the output
            if any(cells):
                lines.append("\t".join(cells))

        sections.append("\n".join(lines))

    workbook.close()
    return "\n\n".join(sections)


def _extract_pdf(file_bytes: bytes) -> str:
    """
    Extract text from a PDF file page-by-page using pypdf.

    Each page is prefixed with a header line (=== Page N ===) so Gemini can
    reason about page boundaries when the document has meaningful structure.

    pypdf is imported lazily — only needed for .pdf files.
    Pages with no extractable text (e.g. scanned image-only pages) are skipped.
    """
    import pypdf  # Lazy import — only needed for .pdf processing

    reader = pypdf.PdfReader(io.BytesIO(file_bytes))
    sections: list[str] = []

    for page_num, page in enumerate(reader.pages, start=1):
        page_text = page.extract_text() or ""
        page_text = page_text.strip()
        if page_text:
            sections.append(f"=== Page {page_num} ===\n{page_text}")

    return "\n\n".join(sections)


def _extract_docx(file_bytes: bytes) -> str:
    """
    Extract text from a Word (.docx) file: body paragraphs in document order,
    then table cells rendered row-by-row as tab-separated text.

    python-docx is imported lazily — only needed for .docx files. Legacy
    binary .doc files are not supported (python-docx reads OOXML only).
    """
    import docx  # Lazy import — only needed for .docx processing

    document = docx.Document(io.BytesIO(file_bytes))
    parts: list[str] = []

    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if text:
            parts.append(text)

    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells]
            if any(cells):
                parts.append("\t".join(cells))

    return "\n".join(parts)


def _extract_pptx(file_bytes: bytes) -> str:
    """
    Extract text from a PowerPoint (.pptx) file slide-by-slide: every shape
    with a text frame, table cells row-by-row, and speaker notes. Each slide
    is prefixed with a header line (=== Slide N ===) so Gemini can reason
    about slide boundaries.

    python-pptx is imported lazily — only needed for .pptx files. Legacy
    binary .ppt files are not supported (python-pptx reads OOXML only).
    """
    from pptx import Presentation  # Lazy import — only needed for .pptx

    presentation = Presentation(io.BytesIO(file_bytes))
    sections: list[str] = []

    for slide_num, slide in enumerate(presentation.slides, start=1):
        parts: list[str] = []

        for shape in slide.shapes:
            if shape.has_text_frame:
                text = shape.text_frame.text.strip()
                if text:
                    parts.append(text)
            if shape.has_table:
                for row in shape.table.rows:
                    cells = [cell.text.strip() for cell in row.cells]
                    if any(cells):
                        parts.append("\t".join(cells))

        if slide.has_notes_slide:
            notes_frame = slide.notes_slide.notes_text_frame
            notes = notes_frame.text.strip() if notes_frame is not None else ""
            if notes:
                parts.append(f"Notes: {notes}")

        if parts:
            sections.append(f"=== Slide {slide_num} ===\n" + "\n".join(parts))

    return "\n\n".join(sections)
