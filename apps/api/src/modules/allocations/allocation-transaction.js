// Caller-owned sessions must already be in a transaction. Never nest one.
export async function runAllocationTransaction(client, session, write) {
    if (session) {
        if (session.inTransaction?.() !== true) throw new Error('Caller session requires an active transaction');
        return write(session);
    }
    const owned = client.startSession();
    try {
        return await owned.withTransaction(() => write(owned), {
            readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }
        });
    } finally { await owned.endSession(); }
}
