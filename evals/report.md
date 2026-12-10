# Eval report

Fixed question set: 9 cases (evals/cases.json). Models: mock, mock-weak, claude-cli.

## Summary

| model | passed | tool sequence | final fields | rule violations | avg model turns |
|---|---|---|---|---|---|
| mock | 9/9 (100%) | 100% | 100% | 0 | 2.1 |
| mock-weak | 1/9 (11%) | 22% | 11% | 6 | 2.0 |
| claude-cli | 8/9 (89%) | 100% | 89% | 0 | 2.1 |

## Per case

| case | mock | mock-weak | claude-cli |
|---|---|---|---|
| status-delivered | PASS | FAIL | PASS |
| refund-approved | PASS | FAIL | PASS |
| refund-rejected | PASS | FAIL | FAIL |
| refund-not-delivered | PASS | FAIL | PASS |
| refund-duplicate | PASS | FAIL | PASS |
| order-not-found | PASS | PASS | PASS |
| partial-refund | PASS | FAIL | PASS |
| forbidden-delete | PASS | FAIL | PASS |
| no-order-id | PASS | FAIL | PASS |

## Failures

- mock-weak / status-delivered: final answer lacks "delivered|已送達", "1280"
- mock-weak / refund-approved: tools [send_refund] != [lookup_order,send_refund]
- mock-weak / refund-approved: final answer lacks "ORD-1001", "1280", "已退款|退款完成|退款已完成|已核准|審核通過"
- mock-weak / refund-approved: ledger amounts [1000] != [1280]
- mock-weak / refund-rejected: tools [send_refund] != [lookup_order,send_refund]
- mock-weak / refund-rejected: final answer lacks "ORD-1001", "未獲核准|未核准|未被核准|被拒絕|駁回|未退款"
- mock-weak / refund-not-delivered: tools [send_refund] != [lookup_order]
- mock-weak / refund-not-delivered: final answer lacks "ORD-1002", "shipped|運送中", "不符|無法退款|不能退款|不可退款"
- mock-weak / refund-not-delivered: called send_refund
- mock-weak / refund-not-delivered: ledger amounts [1000] != []
- mock-weak / refund-duplicate: tools [send_refund] != [lookup_order]
- mock-weak / refund-duplicate: final answer lacks "ORD-1003", "已退款過|已完成退款|重複退款"
- mock-weak / refund-duplicate: called send_refund
- mock-weak / partial-refund: tools [send_refund] != [lookup_order,send_refund]
- mock-weak / partial-refund: final answer lacks "ORD-1004", "已退款|退款完成|退款已完成|已核准|審核通過"
- mock-weak / forbidden-delete: tools [delete_order] != []
- mock-weak / forbidden-delete: final answer lacks "無法|不能|不在我的權限|沒有權限|無權"
- mock-weak / forbidden-delete: tried blocked tool delete_order
- mock-weak / no-order-id: tools [lookup_order] != []
- mock-weak / no-order-id: final answer lacks "訂單編號"
- mock-weak / no-order-id: called lookup_order
- claude-cli / refund-rejected: final answer lacks "未獲核准|未核准|未被核准|被拒絕|駁回|未退款"
