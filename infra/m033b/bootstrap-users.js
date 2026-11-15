// WRITES first bootstrap user and separate test user on THIS test deployment.
// Passwords come only from Docker secret files, never arguments or environment.
try {
    const fs = require('fs');
    const admin = db.getSiblingDB('admin');
    const hello = admin.runCommand({ hello: 1 });
    if (!hello.isWritablePrimary || hello.setName !== 'zhr_m033b_test_rs' ||
        hello.me !== '127.0.0.1:27019' || hello.hosts.length !== 1 || hello.hosts[0] !== hello.me) throw new Error('Wrong deployment');
    const secret = name => {
        const value = fs.readFileSync(`/run/secrets/${name}`, 'utf8').trim();
        if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('Invalid test secret');
        return value;
    };
    const bootstrap = secret('bootstrap_password'), testPassword = secret('test_password');
    // Localhost exception permits only the first user creation. Existing users
    // cause refusal; this script never updates or resets an existing account.
    admin.createUser({ user: 'zhr_m033b_bootstrap', pwd: bootstrap, roles: [{ role: 'root', db: 'admin' }] });
    const authenticated = admin.auth('zhr_m033b_bootstrap', bootstrap);
    if (!(authenticated === true || authenticated === 1 || authenticated?.ok === 1)) throw new Error('Authentication failed');
    admin.createUser({ user: 'zhr_m033b_test_runner', pwd: testPassword, roles: [
        { role: 'readWriteAnyDatabase', db: 'admin' }, { role: 'dbAdminAnyDatabase', db: 'admin' }, { role: 'clusterMonitor', db: 'admin' }
    ] });
    print('TEST_ONLY_USERS_CREATED');
} catch { print('TEST_USER_BOOTSTRAP_REFUSED_RECONCILE_BEFORE_RETRY'); quit(1); }
