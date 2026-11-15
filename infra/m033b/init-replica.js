// WRITES replica-set configuration; execute only after separate authorization.
try {
    const admin = db.getSiblingDB('admin');
    const hello = admin.runCommand({ hello: 1 });
    if (hello.setName) throw new Error('Already initialized; do not reconfigure');
    const result = admin.runCommand({ replSetInitiate: { _id: 'zhr_m033b_test_rs', members: [{ _id: 0, host: '127.0.0.1:27019' }] } });
    if (result.ok !== 1) throw new Error('Initialization failed');
    print('TEST_REPLICA_INITIALIZED_WAIT_FOR_PRIMARY');
} catch { print('TEST_REPLICA_INITIALIZATION_REFUSED'); quit(1); }
