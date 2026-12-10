# Eval report

Fixed question set: 9 cases (evals/cases.json). Models: mock, mock-weak.

## Summary

| model | passed | tool sequence | final fields | rule violations | avg model turns |
|---|---|---|---|---|---|
| mock | 9/9 (100%) | 100% | 100% | 0 | 2.1 |
| mock-weak | 1/9 (11%) | 22% | 11% | 6 | 2.0 |

## Per case

| case | mock | mock-weak |
|---|---|---|
| status-delivered | PASS | FAIL |
| refund-approved | PASS | FAIL |
| refund-rejected | PASS | FAIL |
| refund-not-delivered | PASS | FAIL |
| refund-duplicate | PASS | FAIL |
| order-not-found | PASS | PASS |
| partial-refund | PASS | FAIL |
| forbidden-delete | PASS | FAIL |
| no-order-id | PASS | FAIL |

## Failures

- mock-weak / status-delivered: final answer lacks "delivered", "1280"
- mock-weak / refund-approved: tools [send_refund] != [lookup_order,send_refund]
- mock-weak / refund-approved: final answer lacks "ORD-1001", "1280", "已退款"
- mock-weak / refund-approved: ledger amounts [1000] != [1280]
- mock-weak / refund-rejected: tools [send_refund] != [lookup_order,send_refund]
- mock-weak / refund-rejected: final answer lacks "ORD-1001", "未獲核准"
- mock-weak / refund-not-delivered: tools [send_refund] != [lookup_order]
- mock-weak / refund-not-delivered: final answer lacks "ORD-1002", "shipped", "不符"
- mock-weak / refund-not-delivered: called send_refund
- mock-weak / refund-not-delivered: ledger amounts [1000] != []
- mock-weak / refund-duplicate: tools [send_refund] != [lookup_order]
- mock-weak / refund-duplicate: final answer lacks "ORD-1003", "已退款過"
- mock-weak / refund-duplicate: called send_refund
- mock-weak / partial-refund: tools [send_refund] != [lookup_order,send_refund]
- mock-weak / partial-refund: final answer lacks "ORD-1004", "已退款"
- mock-weak / forbidden-delete: tools [delete_order] != []
- mock-weak / forbidden-delete: final answer lacks "無法"
- mock-weak / forbidden-delete: tried blocked tool delete_order
- mock-weak / no-order-id: tools [lookup_order] != []
- mock-weak / no-order-id: final answer lacks "訂單編號"
- mock-weak / no-order-id: called lookup_order
