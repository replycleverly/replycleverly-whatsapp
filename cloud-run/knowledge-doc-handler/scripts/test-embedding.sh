#!/bin/bash

# --- Configuration ---
# Replace these with your actual values or set them as environment variables
HOST=${KNOWLEDGE_DOC_HANDLER_HOST:-"127.0.0.1:4000"}
WEBHOOK_KEY=${WEBHOOK_KEY:-"Key"}

# Payload Data
DOC_ID="fe4020b6-0360-4a15-8c57-fb075d80759b"
FILE_PATH="new-menu-csv.csv"
DOC_TAG="FILE"  # or "TEXT_TRAINING".lower()

# --- The Request ---
echo "Sending webhook to $HOST...with DOC_ID: $DOC_ID and FILE_PATH: $FILE_PATH and DOC_TAG: $DOC_TAG"

response=$(curl -s -w "\n%{http_code}" -X POST "$HOST/api/webhook/knowledge-upload" \
    -H "Content-Type: application/json" \
    -H "x-webhook-key: $WEBHOOK_KEY" \
    -d "{
        \"doc_id\": \"$DOC_ID\",
        \"file_path\": \"$FILE_PATH\",
        \"doc_tag\": \"$DOC_TAG\"
    }")

# --- Simple Error Handling ---
http_code=$(echo "$response" | tail -n1)
body=$(echo "$response" | sed '$d')

if [ "$http_code" -eq 200 ]; then
    echo "✅ Success! (HTTP $http_code)"
    echo "Response: $body"
else
    echo "❌ Failed! (HTTP $http_code)"
    echo "Response: $body"
    exit 1
fi