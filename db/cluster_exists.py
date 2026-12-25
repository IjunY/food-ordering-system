"""Exits with 0 once some container has set up the database (used by start.sh).

Patroni then keeps the database's identifier in etcd. While the first container is still
busy setting it up, the key is there but empty.
"""

import base64
import json
import os
import sys
import urllib.request

key = f"/service/{os.environ['PATRONI_SCOPE']}/initialize"
body = json.dumps({"key": base64.b64encode(key.encode()).decode()}).encode()

for host in os.environ["PATRONI_ETCD3_HOSTS"].split(","):
    try:
        with urllib.request.urlopen(
            f"http://{host}/v3/kv/range", data=body, timeout=3
        ) as response:
            found = json.load(response).get("kvs", [])
    except OSError:
        continue  # ask the next one
    sys.exit(0 if found and found[0].get("value") else 1)
sys.exit(1)
