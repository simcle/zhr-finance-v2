
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

import { MongoClient } from 'mongodb';

import { loadConfig } from '../src/config.js';

import {
    bootstrapInitialAdmin
} from '../src/modules/auth/bootstrap-admin.js';

const config = loadConfig();

if (
    !['development', 'production'].includes(config.nodeEnv) ||
    config.mongodbDatabase !== 'zhr_finance_v2' ||
    !process.env.MONGODB_URI
) {
    console.error(
        'Bootstrap is restricted to the configured ZHR Finance V2 database.'
    );

    process.exitCode = 1;
} else if (!process.stdin.isTTY) {
    console.error(
        'Bootstrap requires an interactive terminal.'
    );

    process.exitCode = 1;
} else {
    let hideInput = false;

    const terminalOutput = new Writable({
        write(chunk, encoding, callback) {
            if (!hideInput) {
                process.stdout.write(chunk, encoding);
            }

            callback();
        }
    });

    const terminal = createInterface({
        input: process.stdin,
        output: terminalOutput,
        terminal: true,
        historySize: 0
    });

    async function askSecret(label) {
        process.stdout.write(label);
        hideInput = true;

        try {
            return await terminal.question('');
        } finally {
            hideInput = false;
            process.stdout.write('\n');
        }
    }

    let client;

    try {
        console.log('ZHR Finance V2 — Initial ADMIN Bootstrap');
        console.log('Database:', config.mongodbDatabase);
        console.log('No default credentials will be generated.');

        const email = await terminal.question(
            'ADMIN email: '
        );

        const password = await askSecret(
            'ADMIN password (hidden): '
        );

        const confirmation = await askSecret(
            'Confirm password (hidden): '
        );

        if (password !== confirmation) {
            throw new Error(
                'Password confirmation does not match'
            );
        }

        const approval = await terminal.question(
            'Type BOOTSTRAP to create the initial ADMIN: '
        );

        if (approval !== 'BOOTSTRAP') {
            throw new Error('Bootstrap cancelled');
        }

        client = new MongoClient(config.mongodbUri, {
            serverSelectionTimeoutMS: 5000
        });

        await client.connect();

        const user = await bootstrapInitialAdmin({
            client,
            databaseName: config.mongodbDatabase,
            email,
            password
        });

        console.log('\nInitial ADMIN created successfully.');
        console.log('Email:', user.email);
        console.log('Role:', user.role);
        console.log('Status:', user.status);
    } catch (error) {
        console.error(
            '\nBootstrap failed:',
            error.message
        );

        process.exitCode = 1;
    } finally {
        terminal.close();

        if (client) {
            await client.close();
        }
    }
}
