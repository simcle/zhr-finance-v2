import { MongoClient } from 'mongodb';

export function createDatabase(config) {
    const client = new MongoClient(config.mongodbUri, {
        serverSelectionTimeoutMS: 3000
    });

    const db = client.db(config.mongodbDatabase);

    return {
        client,
        db,

        async checkReady() {
            await db.command({ ping: 1 });
            return true;
        },

        async close() {
            await client.close();
        }
    };
}