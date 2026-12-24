# BlueZ fix needed by Pangaea

`gatt-database-restore-external-ccc.patch`: "gatt-database: Restore app CCCs on reconnect".

BlueZ stores the notification subscriptions (CCC values) that a bonded machine wrote to an
application's GATT characteristics, but did not restore them when that machine reconnected. A
HID host (macOS, for one) does not subscribe again after reconnecting, because the Bluetooth spec
says a bonded device keeps them, so it stayed connected but received nothing.

Sent to linux-bluetooth on 2026-12-07 (Patchwork series 1235125); BlueZ's CI passed. Pangaea will
name the first BlueZ release that has it here once it is applied.
