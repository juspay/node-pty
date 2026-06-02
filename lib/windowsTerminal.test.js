"use strict";
/**
 * Copyright (c) 2017, Daniel Imms (MIT License).
 * Copyright (c) 2018, Microsoft Corporation (MIT License).
 */
Object.defineProperty(exports, "__esModule", { value: true });
var fs = require("fs");
var assert = require("assert");
var windowsTerminal_1 = require("./windowsTerminal");
var path = require("path");
var psList = require("ps-list");
function pollForProcessState(desiredState, intervalMs, timeoutMs) {
    if (intervalMs === void 0) { intervalMs = 100; }
    if (timeoutMs === void 0) { timeoutMs = 2000; }
    return new Promise(function (resolve) {
        var tries = 0;
        var interval = setInterval(function () {
            psList({ all: true }).then(function (ps) {
                var success = true;
                var pids = Object.keys(desiredState).map(function (k) { return parseInt(k, 10); });
                console.log('expected pids', JSON.stringify(pids));
                pids.forEach(function (pid) {
                    if (desiredState[pid]) {
                        if (!ps.some(function (p) { return p.pid === pid; })) {
                            console.log("pid ".concat(pid, " does not exist"));
                            success = false;
                        }
                    }
                    else {
                        if (ps.some(function (p) { return p.pid === pid; })) {
                            console.log("pid ".concat(pid, " still exists"));
                            success = false;
                        }
                    }
                });
                if (success) {
                    clearInterval(interval);
                    resolve();
                    return;
                }
                tries++;
                if (tries * intervalMs >= timeoutMs) {
                    clearInterval(interval);
                    var processListing = pids.map(function (k) { return "".concat(k, ": ").concat(desiredState[k]); }).join('\n');
                    assert.fail("Bad process state, expected:\n".concat(processListing));
                    resolve();
                }
            });
        }, intervalMs);
    });
}
function pollForProcessTreeSize(pid, size, intervalMs, timeoutMs) {
    if (intervalMs === void 0) { intervalMs = 100; }
    if (timeoutMs === void 0) { timeoutMs = 2000; }
    return new Promise(function (resolve) {
        var tries = 0;
        var interval = setInterval(function () {
            psList({ all: true }).then(function (ps) {
                var openList = [];
                openList.push(ps.filter(function (p) { return p.pid === pid; }).map(function (p) {
                    return { name: p.name, pid: p.pid };
                })[0]);
                var list = [];
                var _loop_1 = function () {
                    var current = openList.shift();
                    ps.filter(function (p) { return p.ppid === current.pid; }).map(function (p) {
                        return { name: p.name, pid: p.pid };
                    }).forEach(function (p) { return openList.push(p); });
                    list.push(current);
                };
                while (openList.length) {
                    _loop_1();
                }
                console.log('list', JSON.stringify(list));
                var success = list.length === size;
                if (success) {
                    clearInterval(interval);
                    resolve(list);
                    return;
                }
                tries++;
                if (tries * intervalMs >= timeoutMs) {
                    clearInterval(interval);
                    assert.fail("Bad process state, expected: ".concat(size, ", actual: ").concat(list.length));
                }
            });
        }, intervalMs);
    });
}
if (process.platform === 'win32') {
    [false, true].forEach(function (useConptyDll) {
        describe("WindowsTerminal (useConptyDll = ".concat(useConptyDll, ")"), function () {
            describe('kill', function () {
                it('should not crash parent process', function (done) {
                    this.timeout(20000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', [], { useConptyDll: useConptyDll });
                    term.on('exit', function () { return done(); });
                    term.kill();
                });
                it('should kill the process tree', function (done) {
                    this.timeout(20000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', [], { useConptyDll: useConptyDll });
                    var socket = term._socket;
                    var started = false;
                    var startPolling = function () {
                        if (started) {
                            return;
                        }
                        if (term.pid === 0) {
                            setTimeout(startPolling, 50);
                            return;
                        }
                        started = true;
                        // Start sub-processes
                        term.write('powershell.exe\r');
                        term.write('node.exe\r');
                        console.log('start poll for tree size');
                        pollForProcessTreeSize(term.pid, 3, 500, 5000).then(function (list) {
                            assert.strictEqual(list[0].name.toLowerCase(), 'cmd.exe');
                            assert.strictEqual(list[1].name.toLowerCase(), 'powershell.exe');
                            assert.strictEqual(list[2].name.toLowerCase(), 'node.exe');
                            term.kill();
                            var desiredState = {};
                            desiredState[list[0].pid] = false;
                            desiredState[list[1].pid] = false;
                            desiredState[list[2].pid] = false;
                            term.on('exit', function () {
                                pollForProcessState(desiredState, 1000, 5000).then(function () {
                                    done();
                                }).catch(done);
                            });
                        }).catch(done);
                    };
                    if (term.pid > 0) {
                        startPolling();
                    }
                    else {
                        socket.once('ready_datapipe', function () { return setTimeout(startPolling, 50); });
                    }
                });
            });
            describe('pid', function () {
                it('should be 0 before ready and set after ready_datapipe (issue #763)', function (done) {
                    this.timeout(10000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', '/c echo test', { useConptyDll: useConptyDll });
                    // pid may be 0 immediately after construction due to deferred connection
                    var initialPid = term.pid;
                    // Access internal socket to listen for ready_datapipe
                    var socket = term._socket;
                    socket.on('ready_datapipe', function () {
                        // After ready_datapipe, pid should be set to a valid non-zero value
                        setTimeout(function () {
                            assert.notStrictEqual(term.pid, 0, 'pid should be set after ready_datapipe');
                            assert.strictEqual(typeof term.pid, 'number', 'pid should be a number');
                            // If initial was 0, it should now be different (proves the fix works)
                            if (initialPid === 0) {
                                assert.notStrictEqual(term.pid, initialPid, 'pid should be updated from initial value');
                            }
                            term.on('exit', function () { return done(); });
                            term.kill();
                        }, 100);
                    });
                });
            });
            describe('resize', function () {
                it('should throw a non-native exception when resizing an invalid value', function (done) {
                    this.timeout(20000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', [], { useConptyDll: useConptyDll });
                    assert.throws(function () { return term.resize(-1, -1); });
                    assert.throws(function () { return term.resize(0, 0); });
                    assert.doesNotThrow(function () { return term.resize(1, 1); });
                    term.on('exit', function () {
                        done();
                    });
                    term.kill();
                });
                it('should throw a non-native exception when resizing a killed terminal', function (done) {
                    this.timeout(20000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', [], { useConptyDll: useConptyDll });
                    term._defer(function () {
                        term.once('exit', function () {
                            assert.throws(function () { return term.resize(1, 1); });
                            done();
                        });
                        term.destroy();
                    });
                });
            });
            describe('Args as CommandLine', function () {
                it('should not fail running a file containing a space in the path', function (done) {
                    this.timeout(10000);
                    var spaceFolder = path.resolve(__dirname, '..', 'fixtures', 'space folder');
                    if (!fs.existsSync(spaceFolder)) {
                        fs.mkdirSync(spaceFolder);
                    }
                    var cmdCopiedPath = path.resolve(spaceFolder, 'cmd.exe');
                    var data = fs.readFileSync("".concat(process.env.windir, "\\System32\\cmd.exe"));
                    fs.writeFileSync(cmdCopiedPath, data);
                    if (!fs.existsSync(cmdCopiedPath)) {
                        // Skip test if git bash isn't installed
                        return;
                    }
                    var term = new windowsTerminal_1.WindowsTerminal(cmdCopiedPath, '/c echo "hello world"', { useConptyDll: useConptyDll });
                    var result = '';
                    term.on('data', function (data) {
                        result += data;
                    });
                    term.on('exit', function () {
                        assert.ok(result.indexOf('hello world') >= 1);
                        done();
                    });
                });
            });
            describe('env', function () {
                it('should set environment variables of the shell', function (done) {
                    this.timeout(10000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', '/C echo %FOO%', { useConptyDll: useConptyDll, env: { FOO: 'BAR' } });
                    var result = '';
                    term.on('data', function (data) {
                        result += data;
                    });
                    term.on('exit', function () {
                        assert.ok(result.indexOf('BAR') >= 0);
                        done();
                    });
                });
            });
            describe('On close', function () {
                it('should return process zero exit codes', function (done) {
                    this.timeout(10000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', '/C exit', { useConptyDll: useConptyDll });
                    term.on('exit', function (code) {
                        assert.strictEqual(code, 0);
                        done();
                    });
                });
                it('should return process non-zero exit codes', function (done) {
                    this.timeout(10000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', '/C exit 2', { useConptyDll: useConptyDll });
                    term.on('exit', function (code) {
                        assert.strictEqual(code, 2);
                        done();
                    });
                });
            });
            describe('Write', function () {
                it('should accept input', function (done) {
                    this.timeout(10000);
                    var term = new windowsTerminal_1.WindowsTerminal('cmd.exe', '', { useConptyDll: useConptyDll });
                    term.write('exit\r');
                    term.on('exit', function () {
                        done();
                    });
                });
            });
            describe('Regression for #921', function () {
                it('should not crash with concurrent kills while resizing/clearing', function (done) {
                    this.timeout(60000);
                    var N = 30;
                    var terms = [];
                    var ready = 0;
                    var exited = 0;
                    var spamInterval;
                    var cleanup = function (err) {
                        if (spamInterval) {
                            clearInterval(spamInterval);
                            spamInterval = undefined;
                        }
                        done(err);
                    };
                    var startRace = function () {
                        spamInterval = setInterval(function () {
                            for (var _i = 0, terms_2 = terms; _i < terms_2.length; _i++) {
                                var t = terms_2[_i];
                                try {
                                    t.resize(80 + Math.floor(Math.random() * 40), 24 + Math.floor(Math.random() * 20));
                                }
                                catch (e) { /* already exited */ }
                                try {
                                    t.clear();
                                }
                                catch (e) { /* already exited */ }
                            }
                        }, 1);
                        for (var _i = 0, terms_1 = terms; _i < terms_1.length; _i++) {
                            var t = terms_1[_i];
                            try {
                                t.kill();
                            }
                            catch (e) { /* */ }
                        }
                    };
                    var _loop_2 = function (i) {
                        var t = new windowsTerminal_1.WindowsTerminal('cmd.exe', [], { useConptyDll: useConptyDll });
                        terms.push(t);
                        var readied = false;
                        t.on('data', function () {
                            if (readied)
                                return;
                            readied = true;
                            ready++;
                            if (ready === N) {
                                startRace();
                            }
                        });
                        t.on('exit', function () {
                            exited++;
                            if (exited === N) {
                                cleanup();
                            }
                        });
                    };
                    for (var i = 0; i < N; i++) {
                        _loop_2(i);
                    }
                });
            });
        });
    });
}
//# sourceMappingURL=windowsTerminal.test.js.map