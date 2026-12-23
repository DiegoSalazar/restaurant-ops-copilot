#!/bin/sh
# Sends the three events from sample-events.json. Usage: examples/send-sample.sh [base URL]
set -e
url="${1:-http://localhost:3000}/restaurants/rest_123/events"
send() {
  curl -sS -X POST "$url" -H 'content-type: application/json' -d "$1"
  echo
}
send '{"event_id":"evt_1001","restaurant_id":"rest_123","type":"delivery_delay","order_id":"order_5001","timestamp":"2026-07-20T17:55:00Z","delay_minutes":42}'
send '{"event_id":"evt_1002","restaurant_id":"rest_123","type":"customer_complaint","order_id":"order_5001","timestamp":"2026-07-20T18:12:00Z","message":"My order arrived late and the fries were missing."}'
send '{"event_id":"evt_1003","restaurant_id":"rest_123","type":"negative_review","timestamp":"2026-07-20T20:10:00Z","rating":1,"message":"Second time this week items were missing."}'
