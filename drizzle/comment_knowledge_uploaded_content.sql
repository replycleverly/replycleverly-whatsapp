-- Documents the role of knowledge_document_chunks.uploaded_content directly in the
-- database. Applied to the dev project on 2026-07-23 (migration
-- `comment_knowledge_content_json`; column renamed to uploaded_content on 2026-07-23 — the comment carries over with a rename, but use this file for fresh environments); run on staging/production too.

comment on column public.knowledge_document_chunks.uploaded_content is
'Per-kind structured metadata envelope: { title, desc, error? }. Meaning varies by doc_tag — FAQ: title=question, desc=answer (the combined retrievable "Q:/A:" text lives in content); REFLINK: title=target URL to crawl (pipeline input), desc=short description; FILE: title=original file name; IMAGE: title=item name, desc=description; PROMO/UPSELL: title=offer name, desc=offer description; TEXT: title=the literal label "Knowledge text". error = indexer failure reason (mirrors error_details.message), surfaced in the dashboard''s Failed popover. The retrievable text the AI reads always lives in the content column, never here.';
