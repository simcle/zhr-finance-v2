// READ ONLY. Outputs nonsensitive identity facts, never credentials or tokens.
try {
    const password = require('fs').readFileSync('/run/secrets/test_password', 'utf8').trim();
    const admin = db.getSiblingDB('admin');
    const authenticated = admin.auth('zhr_m033b_test_runner', password);
    if (!(authenticated === true || authenticated === 1 || authenticated?.ok === 1)) throw new Error('Authentication failed');
    const hello = admin.runCommand({ hello: 1 });
    if (hello.setName !== 'zhr_m033b_test_rs' || hello.me !== '127.0.0.1:27019' || !hello.isWritablePrimary ||
        !Array.isArray(hello.hosts) || hello.hosts.length !== 1 || hello.hosts[0] !== hello.me ||
        hello.logicalSessionTimeoutMinutes < 1 || hello.maxWireVersion < 13 || !hello.topologyVersion?.processId) throw new Error('Not ready');
    print(JSON.stringify({ replicaSet: hello.setName, hosts: hello.hosts, processId: hello.topologyVersion.processId.toHexString(),
        primary: true, maxWireVersion: hello.maxWireVersion, sessionTimeoutMinutes: hello.logicalSessionTimeoutMinutes }));
} catch { print('TEST_IDENTITY_UNVERIFIED'); quit(1); }
