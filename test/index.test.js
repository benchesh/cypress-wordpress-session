import { createRequire } from 'node:module';
import { test, expect, beforeEach } from 'vitest';

const require = createRequire(import.meta.url);
const { version } = require('../package.json');

let command;
let calls;
let fileContents;
let browserCookies;

// Minimal fake of the Cypress globals: every cy.* command is recorded, and
// `.then` callbacks run synchronously with a canned yield value.
const setupGlobals = () => {
    calls = [];
    const yields = {
        readFile: () => Buffer.from(fileContents),
        url: () => 'http://localhost/wp-admin',
        getAllCookies: () => browserCookies,
    };

    global.Cypress = {
        Commands: { add: (name, fn) => { command = fn; } },
        session: { clearAllSavedSessions() {} },
        log() {},
    };

    global.cy = new Proxy({}, {
        get: (_, name) => (...args) => {
            calls.push({ name, args });
            const chain = {
                then: (cb) => { cb(yields[name]?.()); return chain; },
                should: () => chain,
                invoke: () => chain,
                as: () => chain,
            };
            return chain;
        },
    });
};

const run = (...args) => {
    delete require.cache[require.resolve('../index.js')];
    require('../index.js');
    command(...args);
};

const called = (name) => calls.filter((c) => c.name === name);

beforeEach(() => {
    fileContents = '';
    browserCookies = [{
        name: 'wordpress_logged_in_x', value: 'abc', domain: 'localhost', httpOnly: true, secure: false,
    }];
    setupGlobals();
});

test('throws when username or password is missing', () => {
    expect(() => run('', 'pw', {})).toThrow(/No username supplied/);
    expect(() => run('user', '', {})).toThrow(/No password supplied/);
});

test('does not use cy.exec (removed in Cypress 16)', () => {
    run('user', 'pw', { useSession: false, landingPage: false });
    expect(called('exec')).toHaveLength(0);
});

test('creates the cookie file if missing, then reads it', () => {
    run('user', 'pw', { useSession: false, landingPage: false, cookiesFilepath: 'c.json' });
    const [first] = calls;
    expect(first.name).toBe('writeFile');
    expect(first.args).toEqual(['c.json', '', { flag: 'a+' }]);
    expect(called('readFile').length).toBeGreaterThan(0);
});

test('restores saved cookies for the user into the browser', () => {
    const cookie = {
        name: 'wordpress_logged_in_x', value: 'saved', domain: 'localhost', httpOnly: true, secure: false,
    };
    fileContents = JSON.stringify({ pkgVersion: version, users: { user: [cookie] } });
    run('user', 'pw', { useSession: false, landingPage: false });
    const [set] = called('setCookie');
    expect(set.args[0]).toBe('wordpress_logged_in_x');
    expect(set.args[1]).toBe('saved');
});

test('discards a cookie file from a different package version', () => {
    fileContents = JSON.stringify({ pkgVersion: '0.0.0', users: { user: [{ name: 'a', value: 'b' }] } });
    run('user', 'pw', { useSession: false, landingPage: false });
    expect(called('setCookie')).toHaveLength(0);
});

test('saves new login cookies to the file', () => {
    run('user', 'pw', { useSession: false, landingPage: false, cookiesFilepath: 'c.json' });
    const writes = called('writeFile').filter((c) => c.args[1] !== '');
    expect(writes).toHaveLength(1);
    const saved = JSON.parse(writes[0].args[1]);
    expect(saved.pkgVersion).toBe(version);
    expect(saved.users.user[0].value).toBe('abc');
});

test('wraps setup in cy.session when useSession is true', () => {
    run('user', 'pw', { landingPage: false });
    const [session] = called('session');
    expect(session.args[0]).toEqual(['user', '**']);
});
