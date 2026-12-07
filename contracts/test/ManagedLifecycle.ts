import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { network } from "hardhat";

const require = createRequire(import.meta.url);
const { build } = require("../../frontend/node_modules/esbuild");
const { ethers } = await network.connect();
const peer = "QmQgcpybj5HuMq2w5VBPei87GZ5oRivpxjU8bSePGppneY";

async function harness() {
    const { CID } = await import("../../frontend/node_modules/multiformats/dist/src/cid.js");
    const { create } = await import("../../frontend/node_modules/multiformats/dist/src/hashes/digest.js");
    const pins = new Set<string>();
    const data = new Map<string, Uint8Array>();
    const effects = { add: 0, cat: 0, pin: 0, unpin: 0 };
    const removedPins: string[] = [];
    let kuboFault: ((url: URL, req: IncomingMessage, res: ServerResponse) => boolean | Promise<boolean>) | undefined;
    const faults = { unreadable: false, lostPin: false, lostUnpin: false, rejectSecondPin: false, serveGateway: false };
    const server = createServer(async (req, res) => {
        try {
            const url = new URL(req.url!, "http://localhost");
            const cid = url.searchParams.get("arg")!;
            if (await kuboFault?.(url, req, res)) return;
            if (faults.serveGateway && url.pathname.startsWith("/ipfs/")) {
                const content = data.get(url.pathname.split("/").at(-1)!);
                return content ? res.end(content) : res.writeHead(404).end();
            }
            switch (url.pathname) {
                case "/api/v0/id":
                    return res.end(JSON.stringify({ ID: peer, Addresses: [], PublicKey: "", Protocols: [] }));
                case "/api/v0/pin/ls":
                    if (url.searchParams.get("type") === "recursive") {
                        for (const pin of pins) res.write(JSON.stringify({ Cid: pin, Type: "recursive" }) + "\n");
                    }
                    return res.end();
                case "/api/v0/cat":
                    effects.cat++;
                    if (faults.unreadable || !data.has(cid)) return res.writeHead(404).end("missing block");
                    return res.end(data.get(cid));
                case "/api/v0/pin/rm":
                    effects.unpin++;
                    removedPins.push(cid);
                    pins.delete(cid);
                    if (faults.lostUnpin) return res.writeHead(502).end("lost response");
                    return res.end(JSON.stringify({ Pins: [cid] }));
                case "/api/v0/add":
                case "/api/v0/dag/put": {
                    const form = await new Response(req as never, { headers: req.headers as HeadersInit }).formData();
                    const file = form.get("file") as File;
                    const bytes = new Uint8Array(await file.arrayBuffer());
                    const dag = url.pathname.endsWith("/dag/put");
                    const hash = CID.createV1(dag ? 0x71 : 0x55, create(0x12, createHash("sha256").update(bytes).digest())).toString();
                    if (dag) {
                        effects.pin++;
                        if (faults.rejectSecondPin && effects.pin === 2) {
                            return res.writeHead(400, { "content-type": "application/json" })
                                .end(JSON.stringify({ Message: "rejected metadata pin" }));
                        }
                        pins.add(hash);
                        if (faults.lostPin) return res.writeHead(502).end("lost response");
                        return res.end(JSON.stringify({ Cid: { "/": hash } }));
                    }
                    if (url.searchParams.get("only-hash") !== "true") {
                        effects.add++;
                        data.set(hash, bytes);
                    }
                    return res.end(JSON.stringify({ Name: file.name, Hash: hash, Size: String(bytes.length) }) + "\n");
                }
                default: return res.writeHead(404).end();
            }
        } catch (error) {
            return res.writeHead(500).end(String(error));
        }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const endpoint = "http://127.0.0.1:" + (server.address() as { port: number }).port;
    const directory = await mkdtemp(fileURLToPath(new URL("../../frontend/.audit-", import.meta.url)));
    const path = join(directory, "flow.mjs");
    await build({
        entryPoints: {
            flow: fileURLToPath(new URL("../../frontend/src/components/token/managedNfts.ts", import.meta.url)),
            screen: fileURLToPath(new URL("../../frontend/src/components/token/managedFault.ts", import.meta.url)),
        },
        bundle: true, outdir: directory, entryNames: "[name]", outExtension: { ".js": ".mjs" },
        platform: "node", format: "esm", packages: "external",
        define: {
            "import.meta.env.VITE_MIDDLEWARE_ADDRESS": "undefined",
            "import.meta.env.VITE_MANAGED_IPFS_RPC_URL": JSON.stringify(endpoint),
            "import.meta.env.VITE_MANAGED_IPFS_GATEWAY": JSON.stringify(endpoint),
        },
    });
    const { connectManagedNfts } = await import(pathToFileURL(path).href);
    const [funder] = await ethers.getSigners();
    const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
    await (await funder.sendTransaction({ to: wallet.address, value: ethers.parseEther("2") })).wait();
    const nft = await ethers.deployContract("ManagedMiddleware", ["Audit", "AUD", ethers.id(peer)]);
    const local = new Map<string, string>();
    let session = new Map<string, string>();
    const storage = (map: () => Map<string, string>) => ({
        get length() { return map().size; },
        key: (index: number) => Array.from(map().keys())[index] ?? null,
        getItem: (key: string) => map().get(key) ?? null,
        setItem: (key: string, value: string) => map().set(key, value),
        removeItem: (key: string) => map().delete(key),
    });
    Object.defineProperty(globalThis, "localStorage", { value: storage(() => local), configurable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: storage(() => session), configurable: true });
    const browserLocks = new Set<string>();
    const locks = {
        async request<T>(name: string, options: { ifAvailable: boolean }, run: (lock: { name: string } | null) => Promise<T>) {
            assert.equal(options.ifAvailable, true);
            if (browserLocks.has(name)) return run(null);
            browserLocks.add(name);
            try { return await run({ name }); }
            finally { browserLocks.delete(name); }
        },
    };
    Object.defineProperty(globalThis, "navigator", { value: { locks }, configurable: true });
    let instances = 0;
    const clients = new Set<{ close?: () => void }>();
    const connect = async (independent = false, actor = wallet) => {
        const module = independent ? await import(pathToFileURL(path).href + "?instance=" + ++instances) : { connectManagedNfts };
        const client = await module.connectManagedNfts(actor, nft.target);
        clients.add(client);
        return client;
    };
    const localKey = async () => `managed-nfts:${(await ethers.provider.getNetwork()).chainId}:${nft.target}:${wallet.address}:${session.get("managed-nfts:execution-scope")}`;
    return {
        connect, nft, wallet, localKey, local, effects, faults, pins, endpoint, removedPins, browserLocks,
        screen: () => import(pathToFileURL(join(directory, "screen.mjs")).href),
        setKuboFault: (handler?: typeof kuboFault) => { kuboFault = handler; },
        observation: async () => JSON.parse(local.get((await localKey()) + ":managed-error") ?? "null"),
        newSession: () => { session = new Map(); },
        stop: async () => {
            for (const client of clients) client.close?.();
            server.closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
            await rm(directory, { recursive: true, force: true });
        },
    };
}

const input = (name: string) => ({ name, description: "", recipient: "", image: new File([name], "fixture.txt") });

function interruptBeforeTransaction(wallet: Awaited<ReturnType<typeof harness>>["wallet"], selector: string, message: string) {
    const populate = wallet.populateTransaction.bind(wallet);
    wallet.populateTransaction = async request => {
        if (typeof request.data === "string" && request.data.startsWith(selector)) {
            wallet.populateTransaction = populate;
            throw new Error(message);
        }
        return populate(request);
    };
}

type Harness = Awaited<ReturnType<typeof harness>>;

async function prepareCompensationTrial(h: Harness, operation: "create" | "update") {
    const app = await h.connect();
    const tokenId = 301n;
    h.faults.serveGateway = true;
    if (operation === "update") await (await app.accept("create", null, input("original data"), undefined, { tokenId })).result;
    const selection = operation === "update" ? (await app.list())[0] : null;
    const oldCID = selection ? await h.nft.getLatestCID(tokenId) : undefined;
    const pins = new Set(h.pins);
    return { app, operation, tokenId, selection, oldCID, pins };
}

type CompensationTrial = Awaited<ReturnType<typeof prepareCompensationTrial>>;

async function assertCompensated(h: Harness, trial: CompensationTrial, requestId: string, unpins: number) {
    const { tokenId, selection, oldCID, pins } = trial;
    const item = await h.nft.getRequest(requestId);
    assert.equal((await h.observation()).result, "compensated");
    assert.equal(item.phase, 4n);
    assert.equal(item.committed, false);
    assert.equal(item.imageCleanup, 3n);
    assert.equal(item.metadataCleanup, 3n);
    assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
    for (const cid of new Set<string>([item.metadataCID, item.imageCID])) {
        assert.equal(await h.nft.cidCleanupLock(cid), ethers.ZeroHash);
        assert.equal(await h.nft.pendingCIDReferences(cid), 0n);
        assert.deepEqual([...(await h.nft.getCIDReferences(cid))], [0n, 0n]);
    }
    assert.equal(h.effects.unpin, unpins);
    assert.deepEqual(h.pins, pins);
    const state = await h.nft.getManagedState(tokenId);
    assert.equal(state.deleted, false);
    assert.equal(state.version, selection?.version ?? 0n);
    assert.equal(await h.nft.totalSupply(), selection ? 1n : 0n);
    if (selection && oldCID) {
        assert.equal(await h.nft.tokenURI(tokenId), selection.uri);
        assert.equal(await h.nft.getLatestCID(tokenId), oldCID);
        if (state.owner === h.wallet.address) {
            const [current] = await trial.app.list();
            assert.equal(current.version, selection.version);
            assert.equal(current.uri, selection.uri);
        }
        const response = await fetch(`${h.endpoint}/ipfs/${oldCID}`);
        assert.equal(response.ok, true);
        assert.equal((await response.json()).name, "original data");
    } else {
        assert.equal(state.owner, ethers.ZeroAddress);
    }
}

function holdCommit(h: Harness) {
    const provider = h.wallet.provider!;
    const broadcast = provider.broadcastTransaction.bind(provider);
    const selector = h.nft.interface.getFunction("commit")!.selector;
    provider.broadcastTransaction = async signed => {
        if (!ethers.Transaction.from(signed).data.startsWith(selector)) return broadcast(signed);
        provider.broadcastTransaction = broadcast;
        throw new Error("commit broadcast result unknown");
    };
}

function pauseTransaction(h: Harness, method: string) {
    const selector = h.nft.interface.getFunction(method)!.selector;
    const populate = h.wallet.populateTransaction.bind(h.wallet);
    let release = () => {};
    let entered = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const reached = new Promise<void>(resolve => { entered = resolve; });
    h.wallet.populateTransaction = async tx => {
        if (typeof tx.data === "string" && tx.data.startsWith(selector)) {
            h.wallet.populateTransaction = populate;
            entered();
            await gate;
        }
        return populate(tx);
    };
    return { reached, release };
}

function failBeforeCommitSend(h: Harness, stage: "build" | "estimate" | "sign", abi: typeof ethers.Interface.prototype) {
    const commitSelector = h.nft.interface.getFunction("commit")!.selector;
    const encode = abi.encodeFunctionData;
    const provider = h.wallet.provider!;
    const estimate = provider.estimateGas.bind(provider);
    const sign = h.wallet.signTransaction.bind(h.wallet);
    if (stage === "build") {
        abi.encodeFunctionData = function (fragment, values) {
            if (fragment === "commit" || typeof fragment === "object" && fragment.name === "commit") {
                throw new Error("commit construction rejected");
            }
            return encode.call(this, fragment, values);
        };
    } else if (stage === "estimate") {
        provider.estimateGas = async tx => {
            if (typeof tx.data === "string" && tx.data.startsWith(commitSelector)) {
                throw Object.assign(new Error("commit estimate reverted"), { code: "CALL_EXCEPTION" });
            }
            return estimate(tx);
        };
    } else {
        h.wallet.signTransaction = async tx => {
            if (typeof tx.data === "string" && tx.data.startsWith(commitSelector)) {
                h.wallet.signTransaction = sign;
                throw new Error("commit signature rejected");
            }
            return sign(tx);
        };
    }
    return () => { abi.encodeFunctionData = encode; provider.estimateGas = estimate; h.wallet.signTransaction = sign; };
}

describe("ManagedMiddleware lifecycle with simulated Besu and Kubo", function () {
    this.timeout(30_000);

    describe("F02-07 state consistency across instances", function () {
        it("keeps a read on one block across a foreign commit and updates from the freshest CID", async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const call = provider.call.bind(provider);
            let release = () => {};
            let entered = () => {};
            let releaseCommit = () => {};
            const gate = new Promise<void>(resolve => { release = resolve; });
            const reached = new Promise<void>(resolve => { entered = resolve; });
            try {
                h.faults.serveGateway = true;
                const a = await h.connect();
                const tokenId = 601n;
                await (await a.accept("create", null, input("first"), undefined, { tokenId })).result;
                h.newSession();
                const b = await h.connect(true);
                const [stale] = await b.list();
                const commitGate = pauseTransaction(h, "commit");
                releaseCommit = commitGate.release;
                const thirdJob = await a.accept("update", stale, input("third"), undefined, { targetVersion: 3n });
                await Promise.race([commitGate.reached, thirdJob.result]);
                assert.equal(await h.nft.activeRequestByToken(tokenId), thirdJob.requestId);
                const state = h.nft.interface.getFunction("getManagedState")!.selector;
                const lock = h.nft.interface.getFunction("activeRequestByToken")!.selector;
                const getRequest = h.nft.interface.getFunction("getRequest")!.selector;
                const latestCID = h.nft.interface.getFunction("getLatestCID")!.selector;
                let admissionBlock: unknown;
                const lockBlocks: unknown[] = [];
                const oldRequestPhases: bigint[] = [];
                let expectedCID: string | undefined;
                const executionCids: string[] = [];
                provider.call = async tx => {
                    if (tx.data?.startsWith(lock)) lockBlocks.push(tx.blockTag);
                    if (admissionBlock === undefined && tx.data?.startsWith(state)) {
                        admissionBlock = tx.blockTag;
                        entered();
                        await gate;
                        const observed = await call(tx);
                        const [owner, version, deleted] = h.nft.interface.decodeFunctionResult("getManagedState", observed);
                        assert.equal(owner, h.wallet.address);
                        assert.equal(version, 1n);
                        assert.equal(deleted, false);
                        return observed;
                    }
                    const observed = await call(tx);
                    if (admissionBlock !== undefined && tx.blockTag === admissionBlock && tx.data?.startsWith(getRequest)) {
                        assert.equal(h.nft.interface.decodeFunctionData("getRequest", tx.data)[0], thirdJob.requestId);
                        oldRequestPhases.push(h.nft.interface.decodeFunctionResult("getRequest", observed)[0].phase);
                    }
                    if (expectedCID && tx.data?.startsWith(latestCID)) {
                        executionCids.push(h.nft.interface.decodeFunctionResult("getLatestCID", observed)[0]);
                    }
                    return observed;
                };
                const admitted = b.accept("update", stale, input("fourth"), undefined, { targetVersion: 4n });
                await Promise.race([reached, admitted]);
                releaseCommit();
                await thirdJob.result;
                const [third] = await a.list();
                assert.equal(third.version, 3n);
                assert.equal(third.name, "third");
                expectedCID = await h.nft.getLatestCID(tokenId);
                assert.equal(third.uri, "ipfs://" + expectedCID);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
                release();
                const job = await admitted;
                assert.equal(await job.result, "complete");
                assert.equal(typeof admissionBlock, "number");
                assert.equal(lockBlocks[0], admissionBlock);
                assert.deepEqual(oldRequestPhases, [1n]);
                assert.equal(executionCids[0], expectedCID);
                assert.equal((await h.nft.getManagedState(tokenId)).version, 4n);
                assert.equal((await h.nft.getCIDReferences(expectedCID)).retained, 1n);
            } finally { release(); releaseCommit(); provider.call = call; await h.stop(); }
        });

        it("rejects a queued old owner after an actual on-chain transfer without writing", async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const call = provider.call.bind(provider);
            let release = () => {};
            let enter = () => {};
            const gate = new Promise<void>(resolve => { release = resolve; });
            const reached = new Promise<void>(resolve => { enter = resolve; });
            try {
                const app = await h.connect();
                const tokenId = 602n;
                await (await app.accept("create", null, input("original owner"), undefined, { tokenId })).result;
                const [stale] = await app.list();
                const [, nextOwner] = await ethers.getSigners();
                const selector = h.nft.interface.getFunction("getManagedState")!.selector;
                let reads = 0;
                provider.call = async tx => {
                    if (tx.data?.startsWith(selector) && ++reads === 2) {
                        enter();
                        await gate;
                    }
                    return call(tx);
                };
                const job = await app.accept("update", stale, input("former owner"), undefined, { targetVersion: 2n });
                await Promise.race([reached, job.result]);
                const original = await h.nft.getLatestCID(tokenId);
                await (await h.nft.connect(h.wallet).transferFrom(h.wallet.address, nextOwner.address, tokenId)).wait();
                const nonce = await h.wallet.getNonce("pending");
                const writes = h.effects.add;
                release();
                await assert.rejects(job.result, /所有者|状態が変わ/);
                assert.equal(await h.wallet.getNonce("pending"), nonce);
                assert.equal(h.effects.add, writes);
                assert.equal(h.effects.unpin, 0);
                assert.equal(await h.nft.ownerOf(tokenId), nextOwner.address);
                assert.equal(await h.nft.getLatestCID(tokenId), original);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 0n);
            } finally { release(); provider.call = call; await h.stop(); }
        });
        it("separates pending Create pins, confirmed mint, and release of the queue", async function () {
            const h = await harness();
            let releaseCommit = () => {};
            let releaseConfirm = () => {};
            try {
                h.faults.serveGateway = true;
                const a = await h.connect();
                h.newSession();
                const b = await h.connect(true);
                const tokenId = 603n;
                const commit = pauseTransaction(h, "commit");
                releaseCommit = commit.release;
                const first = await a.accept("create", null, input("new NFT"), undefined, { tokenId });
                await Promise.race([commit.reached, first.result]);
                const prepared = await h.nft.getRequest(first.requestId);
                assert.equal(prepared.phase, 1n);
                assert.equal(prepared.recipient, h.wallet.address);
                assert.equal((await h.nft.getManagedState(tokenId)).owner, ethers.ZeroAddress);
                assert.equal(h.pins.size, 2);
                assert.deepEqual(await b.list(), []);
                assert.equal(await h.nft.activeRequestByToken(tokenId), first.requestId);
                const later = await b.accept("update", null, input("after mint"), undefined, { tokenId, targetVersion: 2n });
                const confirm = pauseTransaction(h, "confirmCommit");
                releaseConfirm = confirm.release;
                releaseCommit();
                await Promise.race([confirm.reached, first.result]);
                const state = await h.nft.getManagedState(tokenId);
                assert.equal(state.owner, h.wallet.address);
                assert.equal(state.version, 1n);
                assert.equal(await h.nft.tokenURI(tokenId), "ipfs://" + prepared.metadataCID);
                assert.equal((await b.list())[0].uri, "ipfs://" + prepared.metadataCID);
                assert.equal((await h.nft.getRequest(first.requestId)).phase, 5n);
                assert.equal(await h.nft.activeRequestByToken(tokenId), first.requestId);
                assert.equal((await h.nft.getRequest(later.requestId)).phase, 0n);
                assert.equal(h.effects.add, 2);
                releaseConfirm();
                assert.equal(await first.result, "complete");
                assert.equal(await later.result, "complete");
                assert.equal((await h.nft.getManagedState(tokenId)).version, 2n);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
            } finally { releaseCommit(); releaseConfirm(); await h.stop(); }
        });

        it("keeps an independent waiter on the old CID until a lost, reverted update is compensated", async function () {
            const h = await harness();
            let release = () => {};
            let enter = () => {};
            const gate = new Promise<void>(resolve => { release = resolve; });
            const reached = new Promise<void>(resolve => { enter = resolve; });
            try {
                h.faults.serveGateway = true;
                const a = await h.connect();
                const tokenId = 604n;
                await (await a.accept("create", null, input("base"), undefined, { tokenId })).result;
                const [old] = await a.list();
                const oldCID = await h.nft.getLatestCID(tokenId);
                const oldPins = new Set(h.pins);
                const originalScope = await h.localKey();
                const populate = h.wallet.populateTransaction.bind(h.wallet);
                const commit = h.nft.interface.getFunction("commit")!.selector;
                h.wallet.populateTransaction = tx => populate(tx.data?.startsWith(commit) ? { ...tx, gasLimit: 23_000n } : tx);
                holdCommit(h);
                const first = await a.accept("update", old, input("failed third"), undefined, { targetVersion: 3n });
                await assert.rejects(first.result, /commit broadcast result unknown/);
                h.wallet.populateTransaction = populate;
                const pending = JSON.parse(h.local.get(originalScope + ":managed-send")!);
                h.newSession();
                const b = await h.connect(true);
                const second = await b.accept("update", old, input("valid second"), undefined, { targetVersion: 2n });
                await ethers.provider.send("evm_setAutomine", [false]);
                await h.wallet.provider!.broadcastTransaction(pending.signed);
                assert.equal(await ethers.provider.getTransactionReceipt(pending.hash), null);
                assert.equal((await b.list())[0].uri, old.uri);
                assert.equal((await h.nft.getManagedState(tokenId)).version, 1n);
                assert.equal(await h.nft.activeRequestByToken(tokenId), first.requestId);
                assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                assert.ok(h.local.has(originalScope + ":managed-send"));
                assert.equal(h.effects.unpin, 0);
                await ethers.provider.send("evm_mine", []);
                await ethers.provider.send("evm_setAutomine", [true]);
                assert.equal((await ethers.provider.getTransactionReceipt(pending.hash))?.status, 0);
                let checked = false;
                h.setKuboFault(async url => {
                    if (url.pathname.endsWith("/pin/rm") && !checked) {
                        checked = true;
                        enter();
                        await gate;
                    }
                    return false;
                });
                const recovery = a.recoverOnStartup();
                await Promise.race([reached, recovery]);
                assert.equal((await h.nft.getRequest(first.requestId)).phase, 2n);
                assert.equal(await h.nft.getLatestCID(tokenId), oldCID);
                assert.equal((await b.list())[0].uri, old.uri);
                assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                assert.equal(h.effects.add, 4);
                release();
                await recovery;
                assert.equal(await second.result, "complete");
                assert.equal(checked, true);
                assert.equal((await h.nft.getRequest(first.requestId)).phase, 4n);
                assert.equal((await h.nft.getManagedState(tokenId)).version, 2n);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
                assert.equal(h.effects.unpin, 2);
                assert.ok([...oldPins].every(cid => h.pins.has(cid)));
                assert.equal((await h.nft.getCIDReferences(oldCID)).retained, 1n);
            } finally {
                release();
                await ethers.provider.send("evm_setAutomine", [true]);
                await h.stop();
            }
        });

        it("keeps Delete incomplete through the pending receipt and partial Unpin", async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const broadcast = provider.broadcastTransaction.bind(provider);
            let release = () => {};
            let sent = () => {};
            let partial = () => {};
            const gate = new Promise<void>(resolve => { release = resolve; });
            const pending = new Promise<void>(resolve => { sent = resolve; });
            const unpinning = new Promise<void>(resolve => { partial = resolve; });
            try {
                const a = await h.connect();
                const tokenId = 605n;
                await (await a.accept("create", null, input("before delete"), undefined, { tokenId })).result;
                const [before] = await a.list();
                h.newSession();
                const b = await h.connect(true);
                const commit = h.nft.interface.getFunction("commit")!.selector;
                provider.broadcastTransaction = async raw => {
                    if (!ethers.Transaction.from(raw).data.startsWith(commit)) return broadcast(raw);
                    await ethers.provider.send("evm_setAutomine", [false]);
                    const tx = await broadcast(raw);
                    assert.equal(await provider.getTransactionReceipt(tx.hash), null);
                    sent();
                    return tx;
                };
                h.setKuboFault(async url => {
                    if (url.pathname.endsWith("/pin/rm") && h.effects.unpin === 1) {
                        partial();
                        await gate;
                    }
                    return false;
                });
                const job = await a.accept("delete", before, input("delete"));
                await Promise.race([pending, job.result]);
                assert.equal((await b.list())[0].uri, before.uri);
                assert.equal((await h.nft.getManagedState(tokenId)).deleted, false);
                assert.equal(h.effects.unpin, 0);
                await assert.rejects(b.accept("update", before, input("during deletion")), /削除/);
                await ethers.provider.send("evm_mine", []);
                await ethers.provider.send("evm_setAutomine", [true]);
                await Promise.race([unpinning, job.result]);
                assert.equal((await h.nft.getManagedState(tokenId)).deleted, true);
                assert.deepEqual(await b.list(), []);
                assert.equal(await h.nft.activeRequestByToken(tokenId), job.requestId);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 2n);
                assert.equal(h.effects.unpin, 1);
                await assert.rejects(b.accept("create", null, input("recreate"), undefined, { tokenId }), /削除/);
                release();
                assert.equal(await job.result, "complete");
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
                assert.equal(h.effects.unpin, 2);
                assert.equal(h.pins.size, 0);
            } finally {
                release();
                provider.broadcastTransaction = broadcast;
                await ethers.provider.send("evm_setAutomine", [true]);
                await h.stop();
            }
        });

    });

    describe("queued CRUD recovery", function () {
        it("accepts a valid pending Create update from another instance", async function () {
            const h = await harness();
            let release = () => {};
            try {
                const app = await h.connect();
                const recipient = ethers.Wallet.createRandom().connect(ethers.provider);
                const [funder] = await ethers.getSigners();
                await (await funder.sendTransaction({ to: recipient.address, value: ethers.parseEther("1") })).wait();
                const gate = pauseTransaction(h, "commit");
                release = gate.release;
                const first = await app.accept("create", null, { ...input("first"), recipient: recipient.address }, undefined, { tokenId: 501n });
                await Promise.race([gate.reached, first.result]);
                assert.equal(await h.nft.activeRequestByToken(501n), first.requestId);
                h.newSession();
                const wrongOwner = await h.connect(true);
                await assert.rejects(wrongOwner.accept("update", null, input("unauthorized"), undefined, { tokenId: 501n }), /所有者/);
                const follow = await h.connect(true, recipient);
                const second = await follow.accept("update", null, input("second"), undefined, { tokenId: 501n, targetVersion: 3n });
                assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                assert.equal(h.effects.add, 2);
                release();
                await first.result;
                await second.result;
                assert.equal((await h.nft.getManagedState(501n)).version, 3n);
                const item = await h.nft.getRequest(second.requestId);
                assert.equal(await h.nft.tokenURI(501n), `ipfs://${item.metadataCID}`);
            } finally { release(); await h.stop(); }
        });

        it("continues from a stale queued update to the next valid update", async function () {
            const h = await harness();
            let release = () => {};
            try {
                const app = await h.connect();
                const tokenId = 502n;
                const selected = { id: tokenId, version: 1n };
                await (await app.accept("create", null, input("seed"), undefined, { tokenId })).result;
                const gate = pauseTransaction(h, "commit");
                release = gate.release;
                const first = await app.accept("update", selected, input("version 3"), undefined, { targetVersion: 3n });
                await Promise.race([gate.reached, first.result]);
                const stale = await app.accept("update", selected, input("version 2"), undefined, { targetVersion: 2n });
                const next = await app.accept("update", selected, input("version 4"), undefined, { targetVersion: 4n });
                const rejected = assert.rejects(stale.result, /バージョン/);
                release();
                await first.result;
                await rejected;
                await next.result;
                assert.equal((await h.nft.getRequest(stale.requestId)).phase, 0n);
                assert.equal((await h.nft.getManagedState(tokenId)).version, 4n);
                assert.equal(h.effects.add, 6);
                assert.equal(h.local.has(`${await h.localKey()}:waiting`), false);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
            } finally { release(); await h.stop(); }
        });

        for (const successor of ["update", "delete"] as const) {
            it(`rejects an independent ${successor} after its pending Create fails and compensates`, async function () {
                const h = await harness();
                let release = () => {};
                try {
                    const app = await h.connect();
                    const gate = pauseTransaction(h, "commit");
                    release = gate.release;
                    const tokenId = 504n;
                    const first = await app.accept("create", null, input("not issued"), undefined, { tokenId });
                    await Promise.race([gate.reached, first.result]);
                    const { Interface } = await import("../../frontend/node_modules/ethers/lib.esm/ethers.js");
                    const restore = failBeforeCommitSend(h, "sign", Interface.prototype);
                    h.newSession();
                    const follow = await h.connect(true);
                    const second = await follow.accept(successor, null, input("after create"), undefined, { tokenId });
                    const rejected = assert.rejects(second.result, /対象NFTの状態が変わりました/);
                    assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                    release();
                    try { await assert.rejects(first.result, /補償済み/); } finally { restore(); }
                    await rejected;
                    assert.equal(await h.nft.totalSupply(), 0n);
                    assert.equal((await h.nft.getRequest(first.requestId)).phase, 4n);
                    assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                    assert.equal(h.effects.add, 2);
                    assert.equal(h.effects.unpin, 2);
                } finally { release(); await h.stop(); }
            });
        }

        for (const succeeds of [true, false]) {
            it(`deletes the confirmed CID after an independent update ${succeeds ? "commits" : "aborts"}`, async function () {
                const h = await harness();
                let release = () => {};
                try {
                    const trial = await prepareCompensationTrial(h, "update");
                    const gate = pauseTransaction(h, "commit");
                    release = gate.release;
                    const first = await trial.app.accept("update", trial.selection, input("new data"), undefined, { targetVersion: 3n });
                    await Promise.race([gate.reached, first.result]);
                    const updated = await h.nft.getRequest(first.requestId);
                    if (!succeeds) {
                        const { Interface } = await import("../../frontend/node_modules/ethers/lib.esm/ethers.js");
                        const restore = failBeforeCommitSend(h, "sign", Interface.prototype);
                        h.newSession();
                        const follow = await h.connect(true);
                        const second = await follow.accept("delete", trial.selection, input("after rollback"));
                        release();
                        try { await assert.rejects(first.result, /補償済み/); } finally { restore(); }
                        await second.result;
                        const item = await h.nft.getRequest(second.requestId);
                        assert.equal(item.metadataCID, trial.oldCID);
                        assert.equal(item.version, 1n);
                        assert.equal(h.pins.size, 0);
                        assert.equal(h.effects.unpin, 4);
                    } else {
                        h.newSession();
                        const follow = await h.connect(true);
                        const second = await follow.accept("delete", trial.selection, input("after update"));
                        release();
                        await first.result;
                        await second.result;
                        const item = await h.nft.getRequest(second.requestId);
                        assert.equal(item.metadataCID, updated.metadataCID);
                        assert.equal(item.version, 3n);
                        assert.deepEqual(h.pins, trial.pins);
                        assert.equal(h.effects.unpin, 2);
                    }
                    assert.equal((await h.nft.getManagedState(trial.tokenId)).deleted, true);
                    assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                } finally { release(); await h.stop(); }
            });
        }

        for (const targetVersion of [2n, 4n]) {
            it(`revalidates independent Update target ${targetVersion} after version 3 commits`, async function () {
                const h = await harness();
                let release = () => {};
                try {
                    const trial = await prepareCompensationTrial(h, "update");
                    const gate = pauseTransaction(h, "commit");
                    release = gate.release;
                    const first = await trial.app.accept("update", trial.selection, input("version 3"), undefined, { targetVersion: 3n });
                    await Promise.race([gate.reached, first.result]);
                    h.newSession();
                    const follow = await h.connect(true);
                    const second = await follow.accept("update", trial.selection, input(`version ${targetVersion}`), undefined, { targetVersion });
                    const succeeds = targetVersion === 4n;
                    const result = succeeds ? second.result : assert.rejects(second.result, /バージョン/);
                    assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                    release();
                    await first.result;
                    await result;
                    assert.equal((await h.nft.getManagedState(trial.tokenId)).version, succeeds ? 4n : 3n);
                    assert.equal((await h.nft.getRequest(second.requestId)).phase, succeeds ? 3n : 0n);
                    assert.equal(h.effects.add, succeeds ? 6 : 4);
                    if (succeeds) assert.equal(await h.nft.updateTargetVersion(second.requestId), 4n);
                } finally { release(); await h.stop(); }
            });
        }

        it("uses the same request ID when another execution acquires the lock after admission", async function () {
            const h = await harness();
            let release = () => {};
            try {
                const trial = await prepareCompensationTrial(h, "update");
                const gate = pauseTransaction(h, "prepareUpdate");
                release = gate.release;
                let waitingAgain = () => {};
                const requeued = new Promise<void>(resolve => { waitingAgain = resolve; });
                const waits: boolean[] = [];
                const job = await trial.app.accept("update", trial.selection, input("version 4"), waiting => {
                    waits.push(waiting);
                    if (waits.length === 3 && waiting) waitingAgain();
                }, { targetVersion: 4n });
                await Promise.race([gate.reached, job.result]);
                const other = ethers.id("wins the lock while another call builds prepare");
                const old = await h.nft.getRequest((await h.nft.queryFilter(h.nft.filters.RequestPrepared()))[0].args.requestId);
                const chain = h.nft.connect(h.wallet);
                await (await chain.prepareUpdate(other, trial.tokenId, 1n, 3n, old.metadataCID, old.imageCID)).wait();
                release();
                await Promise.race([requeued, job.result]);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 0n);
                assert.equal(h.effects.add, 2);
                await (await chain.abortUnstarted(other)).wait();
                await (await chain.reserveCleanup(other, false)).wait();
                await (await chain.reserveCleanup(other, true)).wait();
                assert.equal(await job.result, "complete");
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
                assert.equal(await h.nft.updateTargetVersion(job.requestId), 4n);
                assert.equal(h.effects.add, 4);
                assert.deepEqual(waits, [true, false, true, false]);
            } finally { release(); await h.stop(); }
        });

        it("performs an unrelated NFT operation while a foreign NFT lock keeps a request waiting", async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const call = provider.call.bind(provider);
            try {
                const trial = await prepareCompensationTrial(h, "update");
                const target = trial.tokenId;
                const locked = ethers.id("foreign Update remains active");
                const [active] = await h.nft.queryFilter(h.nft.filters.RequestPrepared());
                const prior = await h.nft.getRequest(active.args.requestId);
                await (await h.nft.connect(h.wallet).prepareUpdate(locked, target, 1n, 2n, prior.metadataCID, prior.imageCID)).wait();
                h.newSession();
                const follow = await h.connect(true);
                const waiting = await follow.accept("update", trial.selection, input("wait on A"));
                let checks = 0;
                const readLock = h.nft.interface.encodeFunctionData("activeRequestByToken", [target]);
                provider.call = async tx => {
                    if (tx.data === readLock && ++checks <= 2) {
                        throw Object.assign(new Error("waiting state RPC timed out"), { code: "TIMEOUT" });
                    }
                    return call(tx);
                };
                const independent = await follow.accept("create", null, input("independent B"), undefined, { tokenId: 506n });
                assert.equal(await independent.result, "complete");
                assert.ok(checks > 0);
                assert.equal((await h.nft.getRequest(waiting.requestId)).phase, 0n);
                assert.equal(await h.nft.activeRequestByToken(target), locked);
                assert.equal((await h.nft.getManagedState(506n)).version, 1n);
                assert.equal(h.effects.add, 4);
                follow.close();
                await assert.rejects(waiting.result, /実行画面が終了/);
                assert.ok(h.local.get(`${await h.localKey()}:waiting`)?.includes(waiting.requestId));
                const atClose = checks;
                await new Promise(resolve => setTimeout(resolve, 650));
                assert.equal(checks, atClose);
            } finally { provider.call = call; await h.stop(); }
        });

        it("continues after partial compensation and serializes duplicate recovery notifications", async function () {
            const h = await harness();
            let release = () => {};
            try {
                const trial = await prepareCompensationTrial(h, "update");
                const gate = pauseTransaction(h, "commit");
                release = gate.release;
                const first = await trial.app.accept("update", trial.selection, input("compensated"), undefined, { targetVersion: 3n });
                await Promise.race([gate.reached, first.result]);
                const { Interface } = await import("../../frontend/node_modules/ethers/lib.esm/ethers.js");
                const restore = failBeforeCommitSend(h, "sign", Interface.prototype);
                const storage = localStorage;
                const set = storage.setItem.bind(storage);
                storage.setItem = (key, value) => {
                    if (key.includes(":unpin:") && h.effects.unpin === 1 && value === "dispatched") {
                        throw new Error("temporary interruption before second Unpin");
                    }
                    set(key, value);
                };
                const second = await trial.app.accept("update", trial.selection, input("next"), undefined, { targetVersion: 2n });
                release();
                try { await assert.rejects(first.result, /temporary interruption/); } finally { restore(); }
                assert.equal((await h.nft.getRequest(first.requestId)).phase, 2n);
                assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                assert.equal(h.effects.unpin, 1);
                storage.setItem = set;
                await Promise.all([trial.app.resumeManaged(), trial.app.recoverOnStartup(), trial.app.recoverOnStartup()]);
                assert.equal(await second.result, "complete");
                assert.equal((await h.nft.getRequest(first.requestId)).phase, 4n);
                assert.equal((await h.nft.getRequest(second.requestId)).phase, 3n);
                assert.equal((await h.nft.getManagedState(trial.tokenId)).version, 2n);
                assert.equal(h.effects.add, 6);
                assert.equal(h.effects.unpin, 2);
            } finally { release(); await h.stop(); }
        });

        for (const succeeds of [true, false]) {
            it(`automatically resumes a waiting update when the original commit ${succeeds ? "succeeds" : "reverts"}`, async function () {
                const h = await harness();
                try {
                    const app = await h.connect();
                    const tokenId = 503n;
                    await (await app.accept("create", null, input("seed"), undefined, { tokenId })).result;
                    const selected = { id: tokenId, version: 1n };
                    const populate = h.wallet.populateTransaction.bind(h.wallet);
                    const commit = h.nft.interface.getFunction("commit")!.selector;
                    if (!succeeds) {
                        h.wallet.populateTransaction = tx => populate(
                            typeof tx.data === "string" && tx.data.startsWith(commit) ? { ...tx, gasLimit: 23_000n } : tx);
                    }
                    holdCommit(h);
                    const first = await app.accept("update", selected, input("prior"), undefined, { targetVersion: 3n });
                    await assert.rejects(first.result, /commit broadcast result unknown/);
                    h.wallet.populateTransaction = populate;
                    const pending = JSON.parse(h.local.get(`${await h.localKey()}:managed-send`)!);
                    const targetVersion = succeeds ? 4n : 2n;
                    const waiting: boolean[] = [];
                    const second = await app.accept("update", selected, input("waiting"), value => waiting.push(value), { targetVersion });
                    assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                    assert.equal(h.effects.add, 4);
                    await ethers.provider.send("evm_setAutomine", [false]);
                    try {
                        await h.wallet.provider!.broadcastTransaction(pending.signed);
                        assert.equal(await h.wallet.provider!.getTransactionReceipt(pending.hash), null);
                        await new Promise(resolve => setTimeout(resolve, 650));
                        assert.equal(await h.nft.activeRequestByToken(tokenId), first.requestId);
                        assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                        assert.equal(h.effects.add, 4);
                        assert.equal(h.effects.unpin, 0);
                        await ethers.provider.send("evm_mine", []);
                    } finally { await ethers.provider.send("evm_setAutomine", [true]); }
                    assert.equal(await second.result, "complete");
                    assert.equal((await h.nft.getManagedState(tokenId)).version, targetVersion);
                    assert.equal((await h.nft.getRequest(first.requestId)).phase, succeeds ? 3n : 4n);
                    assert.equal(h.effects.unpin, succeeds ? 0 : 2);
                    assert.deepEqual(waiting, [true, false]);
                    assert.equal(h.effects.add, 6);
                } finally { await h.stop(); }
            });
        }
    });

    describe("startup safety and Delete compensation", function () {
        it("keeps both pins and releases the NFT lock after a mined Delete failure", async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const broadcast = provider.broadcastTransaction.bind(provider);
            try {
                const app = await h.connect();
                const tokenId = 401n;
                await (await app.accept("create", null, input("preserved on Delete failure"), undefined, { tokenId })).result;
                const [before] = await app.list();
                const pins = new Set(h.pins);
                const commit = h.nft.interface.getFunction("commit")!.selector;
                const populate = h.wallet.populateTransaction.bind(h.wallet);
                h.wallet.populateTransaction = tx => populate(
                    typeof tx.data === "string" && tx.data.startsWith(commit) ? { ...tx, gasLimit: 23_000n } : tx);
                provider.broadcastTransaction = async signed => {
                    if (!ethers.Transaction.from(signed).data.startsWith(commit)) return broadcast(signed);
                    await ethers.provider.send("evm_setAutomine", [false]);
                    try {
                        const sent = await broadcast(signed);
                        await ethers.provider.send("evm_mine", []);
                        return sent;
                    } finally { await ethers.provider.send("evm_setAutomine", [true]); }
                };
                const job = await app.accept("delete", before, input("failed Delete"));
                await assert.rejects(job.result, /チェーン取引が拒否/);
                const failure = await h.observation();
                assert.equal((await provider.getTransactionReceipt(failure.hash))?.status, 0);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
                assert.equal((await h.nft.getManagedState(tokenId)).deleted, false);
                assert.equal(await h.nft.getLatestCID(tokenId), before.uri.slice(7));
                const [after] = await app.list();
                assert.equal(after.uri, before.uri);
                assert.equal(after.version, before.version);
                assert.deepEqual(h.pins, pins);
                assert.equal(h.effects.unpin, 0);
            } finally { provider.broadcastTransaction = broadcast; await h.stop(); }
        });

        it("recovers X3 from confirmed preparation before the first Unpin", async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                const tokenId = 402n;
                await (await app.accept("create", null, input("X3"), undefined, { tokenId })).result;
                const storage = localStorage;
                const set = storage.setItem.bind(storage);
                storage.setItem = (key, value) => {
                    if (key.includes(":unpin:") && value === "dispatched") throw new Error("interrupted before Unpin dispatch");
                    set(key, value);
                };
                const job = await app.accept("delete", { id: tokenId, version: 1n }, input("delete"));
                await assert.rejects(job.result, /interrupted before Unpin dispatch/);
                storage.setItem = set;
                const pending = await h.nft.getRequest(job.requestId);
                assert.equal(pending.metadataCleanup, 2n);
                assert.equal(await h.nft.cidCleanupLock(pending.metadataCID), job.requestId);
                assert.equal((await h.nft.getManagedState(tokenId)).deleted, true);
                assert.equal(h.effects.unpin, 0);
                h.newSession();
                await (await h.connect(true)).recoverOnStartup();
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
                assert.equal(h.effects.unpin, 2);
                assert.equal(new Set(h.removedPins).size, 2);
                assert.equal(h.pins.size, 0);
                assert.equal(await h.nft.totalSupply(), 0n);
                assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
                assert.equal(await h.nft.cidCleanupLock(pending.metadataCID), ethers.ZeroHash);
                assert.equal(await h.nft.cidCleanupLock(pending.imageCID), ethers.ZeroHash);
                assert.ok(![...h.local.keys()].some(key => key.includes(`:unpin:${job.requestId}:`)));
            } finally { await h.stop(); }
        });

        it("recovers a confirmed Unpin preparation still in the previous session outbox", async function () {
            const h = await harness();
            try {
                const trial = await prepareCompensationTrial(h, "update");
                const outboxKey = `${await h.localKey()}:managed-send`;
                const storage = localStorage;
                const set = storage.setItem.bind(storage);
                storage.setItem = (key, value) => {
                    if (key.includes(":unpin:") && JSON.parse(value).confirmed) throw new Error("interrupted after preparation receipt");
                    set(key, value);
                };
                const job = await trial.app.accept("delete", trial.selection, input("armed Unpin"));
                await assert.rejects(job.result, /interrupted after preparation receipt/);
                storage.setItem = set;
                const pending = JSON.parse(h.local.get(outboxKey)!);
                assert.equal(pending.method, "markCleanupSent");
                assert.equal((await h.wallet.provider!.getTransactionReceipt(pending.hash))?.status, 1);
                assert.equal(h.effects.unpin, 0);
                h.newSession();
                await (await h.connect(true)).recoverOnStartup();
                assert.equal(h.local.has(outboxKey), false);
                assert.equal(h.effects.unpin, 2);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
                assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
            } finally { await h.stop(); }
        });

        it("aborts an unsent Delete on startup in a new execution scope", async function () {
            const h = await harness();
            try {
                const trial = await prepareCompensationTrial(h, "update");
                interruptBeforeTransaction(h.wallet, h.nft.interface.getFunction("commit")!.selector, "interrupted before Delete commit");
                const job = await trial.app.accept("delete", trial.selection, input("unsent Delete"));
                await assert.rejects(job.result, /interrupted before Delete commit/);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 1n);
                h.newSession();
                await (await h.connect(true)).recoverOnStartup();
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
                assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                assert.equal(await h.nft.tokenURI(trial.tokenId), trial.selection!.uri);
                assert.deepEqual(h.pins, trial.pins);
                assert.equal(h.effects.unpin, 0);
            } finally { await h.stop(); }
        });

        for (const operation of ["create", "update"] as const) {
            it(`recovers X6 for ${operation} before any IPFS save`, async function () {
                const h = await harness();
                try {
                    const trial = await prepareCompensationTrial(h, operation);
                    const beforeSaves = h.effects.add;
                    const storage = localStorage;
                    const set = storage.setItem.bind(storage);
                    storage.setItem = (key, value) => {
                        if (key.includes(":upload:")) throw new Error("interrupted before IPFS save");
                        set(key, value);
                    };
                    const job = await trial.app.accept(operation, trial.selection, input("not saved"), undefined, { tokenId: trial.tokenId });
                    await assert.rejects(job.result, /interrupted before IPFS save/);
                    storage.setItem = set;
                    assert.equal((await h.nft.getRequest(job.requestId)).uploadStarted, true);
                    assert.equal(h.effects.add, beforeSaves);
                    h.newSession();
                    await (await h.connect(true)).recoverOnStartup();
                    assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
                    assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                    assert.equal(h.effects.unpin, 0);
                    assert.deepEqual(h.pins, trial.pins);
                    assert.equal(await h.nft.totalSupply(), trial.selection ? 1n : 0n);
                    assert.ok(![...h.local.keys()].some(key => key.endsWith(`:upload-details:${job.requestId}`)));
                    if (trial.selection) {
                        assert.equal(await h.nft.tokenURI(trial.tokenId), trial.selection.uri);
                        assert.equal(await h.nft.getLatestCID(trial.tokenId), trial.oldCID);
                        assert.equal((await h.nft.getManagedState(trial.tokenId)).version, trial.selection.version);
                    }
                } finally { await h.stop(); }
            });
        }

        for (const operation of ["create", "update"] as const) {
            for (const retained of [1, 2]) {
                it(`recovers ${operation} after ${retained} acknowledged IPFS pin(s) and before commit`, async function () {
                    const h = await harness();
                    try {
                        const trial = await prepareCompensationTrial(h, operation);
                        const storage = localStorage;
                        const set = storage.setItem.bind(storage);
                        storage.setItem = (key, value) => {
                            if (retained === 1 && key.includes(":upload-details:")) {
                                const { stages } = JSON.parse(value);
                                if (stages[0] === "pinned" && stages[1] === "data-writing") {
                                    throw new Error("interrupted before next save");
                                }
                            }
                            if (key.includes(":upload:") && value === "acknowledged") throw new Error("interrupted before upload summary");
                            set(key, value);
                        };
                        const job = await trial.app.accept(operation, trial.selection, input("staged data"), undefined, { tokenId: trial.tokenId });
                        await assert.rejects(job.result, /interrupted before upload summary/);
                        storage.setItem = set;
                        assert.equal(h.pins.size, trial.pins.size + retained);
                        assert.equal(await h.nft.activeRequestByToken(trial.tokenId), job.requestId);
                        h.newSession();
                        await (await h.connect(true)).recoverOnStartup();
                        const item = await h.nft.getRequest(job.requestId);
                        assert.equal(item.phase, 4n);
                        assert.equal(item.committed, false);
                        assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                        assert.equal(h.effects.unpin, retained);
                        assert.deepEqual(h.pins, trial.pins);
                        if (trial.selection) {
                            assert.equal(await h.nft.tokenURI(trial.tokenId), trial.selection.uri);
                            const response = await fetch(`${h.endpoint}/ipfs/${trial.oldCID}`);
                            assert.equal((await response.json()).name, "original data");
                        } else assert.equal(await h.nft.totalSupply(), 0n);
                    } finally { await h.stop(); }
                });
            }
        }

        for (const operation of ["create", "update", "delete"] as const) {
            it(`resumes only the remaining CID of ${operation} compensation after the second Unpin is armed`, async function () {
                const h = await harness();
                try {
                    const trial = await prepareCompensationTrial(h, operation === "delete" ? "update" : operation);
                    const storage = localStorage;
                    const set = storage.setItem.bind(storage);
                    if (operation !== "delete") h.faults.unreadable = true;
                    storage.setItem = (key, value) => {
                        if (h.effects.unpin === 1 && key.includes(":unpin:") && value === "dispatched") {
                            throw new Error("interrupted before second Unpin");
                        }
                        set(key, value);
                    };
                    const job = await trial.app.accept(operation, trial.selection, input("pending cleanup"), undefined, { tokenId: trial.tokenId });
                    await assert.rejects(job.result, /interrupted before second Unpin/);
                    storage.setItem = set;
                    const item = await h.nft.getRequest(job.requestId);
                    assert.equal(item.phase, 2n);
                    assert.equal(item.metadataCleanup, 3n);
                    assert.equal(item.imageCleanup, 2n);
                    assert.equal(h.effects.unpin, 1);
                    h.newSession();
                    await (await h.connect(true)).recoverOnStartup();
                    assert.equal((await h.nft.getRequest(job.requestId)).phase, operation === "delete" ? 3n : 4n);
                    assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                    assert.equal(await h.nft.cidCleanupLock(item.imageCID), ethers.ZeroHash);
                    assert.equal(h.effects.unpin, 2);
                    assert.equal(new Set(h.removedPins).size, 2);
                    assert.deepEqual(h.pins, operation === "delete" ? new Set() : trial.pins);
                    const state = await h.nft.getManagedState(trial.tokenId);
                    assert.equal(state.deleted, operation === "delete");
                    if (operation === "update") assert.equal(await h.nft.tokenURI(trial.tokenId), trial.selection!.uri);
                } finally { await h.stop(); }
            });
        }

        for (const operation of ["create", "delete"] as const) {
            it(`leaves a live ${operation} execution in control of its recorded IPFS operation`, async function () {
                const h = await harness();
                let release = () => {};
                try {
                    const trial = await prepareCompensationTrial(h, operation === "create" ? "create" : "update");
                    let reached = () => {};
                    const waiting = new Promise<void>(resolve => { reached = resolve; });
                    const gate = new Promise<void>(resolve => { release = resolve; });
                    let paused = false;
                    h.setKuboFault(async url => {
                        if (paused || !url.pathname.endsWith("/pin/ls")) return false;
                        const prepared = [...h.local].some(([entry, raw]) => operation === "create"
                            ? entry.includes(":upload-details:")
                            : entry.includes(":unpin:") && raw.includes('"confirmed":"0x'));
                        if (!prepared) return false;
                        paused = true;
                        reached();
                        await gate;
                        return false;
                    });
                    const originalKey = await h.localKey();
                    const job = await trial.app.accept(operation, trial.selection, input("live operation"), undefined, { tokenId: trial.tokenId });
                    await Promise.race([waiting, job.result]);
                    assert.ok(h.browserLocks.has(originalKey));
                    const phase = (await h.nft.getRequest(job.requestId)).phase;
                    const effects = { ...h.effects };
                    h.newSession();
                    await assert.rejects((await h.connect(true)).recoverOnStartup(), /同じ実行記録を使用中/);
                    assert.equal((await h.nft.getRequest(job.requestId)).phase, phase);
                    assert.deepEqual(h.effects, effects);
                    release();
                    assert.equal(await job.result, "complete");
                    assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                } finally { release(); await h.stop(); }
            });
        }

        for (const operation of ["create", "update", "delete"] as const) {
            for (const outcome of ["pending", "reverted", "mined"] as const) {
                it(`reconciles a ${outcome} ${operation} commit after losing the original response`, async function () {
                    const h = await harness();
                    let pausedMining = false;
                    try {
                        const trial = await prepareCompensationTrial(h, operation === "create" ? "create" : "update");
                        if (outcome === "reverted") {
                            const commit = h.nft.interface.getFunction("commit")!.selector;
                            const populate = h.wallet.populateTransaction.bind(h.wallet);
                            h.wallet.populateTransaction = tx => populate(
                                typeof tx.data === "string" && tx.data.startsWith(commit) ? { ...tx, gasLimit: 23_000n } : tx);
                        }
                        holdCommit(h);
                        const job = await trial.app.accept(operation, trial.selection, input("commit after restart"), undefined, { tokenId: trial.tokenId });
                        await assert.rejects(job.result, /commit broadcast result unknown/);
                        const outboxKey = (await h.localKey()) + ":managed-send";
                        const pending = JSON.parse(h.local.get(outboxKey)!);
                        assert.equal(pending.requestId, job.requestId);
                        const provider = h.wallet.provider!;
                        await ethers.provider.send("evm_setAutomine", [false]);
                        pausedMining = true;
                        await provider.broadcastTransaction(pending.signed);
                        if (outcome !== "pending") {
                            await ethers.provider.send("evm_mine", []);
                            await ethers.provider.send("evm_setAutomine", [true]);
                            pausedMining = false;
                            assert.equal((await provider.getTransactionReceipt(pending.hash))?.status, outcome === "reverted" ? 0 : 1);
                        }
                        if (outcome !== "pending") h.newSession();
                        const recovery = await h.connect(true);
                        if (outcome === "pending") {
                            await assert.rejects(recovery.recoverOnStartup(), /取引が確定するまで/);
                            assert.equal((await h.nft.getRequest(job.requestId)).phase, 1n);
                            assert.equal(await h.nft.activeRequestByToken(trial.tokenId), job.requestId);
                            assert.equal(JSON.parse(h.local.get(outboxKey)!).hash, pending.hash);
                            assert.equal(h.effects.unpin, 0);
                            assert.equal(h.pins.size, trial.pins.size + (operation === "delete" ? 0 : 2));
                            return;
                        }
                        await recovery.recoverOnStartup();
                        const item = await h.nft.getRequest(job.requestId);
                        const state = await h.nft.getManagedState(trial.tokenId);
                        assert.equal(item.phase, outcome === "mined" ? 3n : 4n);
                        assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                        assert.equal(h.local.has(outboxKey), false);
                        if (outcome === "reverted") {
                            assert.equal(h.effects.unpin, operation === "delete" ? 0 : 2);
                            assert.deepEqual(h.pins, trial.pins);
                            assert.equal(state.version, trial.selection?.version ?? 0n);
                            if (trial.selection) assert.equal(await h.nft.tokenURI(trial.tokenId), trial.selection.uri);
                        } else if (operation === "delete") {
                            assert.equal(state.deleted, true);
                            assert.equal(await h.nft.totalSupply(), 0n);
                            assert.equal(h.effects.unpin, 2);
                            assert.equal(h.pins.size, 0);
                        } else {
                            assert.equal(await h.nft.totalSupply(), 1n);
                            assert.equal(state.version, operation === "create" ? 1n : 2n);
                            assert.equal(await h.nft.getLatestCID(trial.tokenId), item.metadataCID);
                            assert.equal(h.pins.size, trial.pins.size + 2);
                            assert.equal(h.effects.unpin, 0);
                        }
                    } finally {
                        if (pausedMining) {
                            await ethers.provider.send("evm_mine", []);
                            await ethers.provider.send("evm_setAutomine", [true]);
                        }
                        await h.stop();
                    }
                });
            }
        }

        it("cleans settled Delete records without resending either Unpin", async function () {
            const h = await harness();
            try {
                const trial = await prepareCompensationTrial(h, "update");
                const storage = localStorage;
                const remove = storage.removeItem.bind(storage);
                storage.removeItem = key => {
                    if (h.effects.unpin === 2 && key.includes(":unpin:")) throw new Error("interrupted before removing the acknowledgment");
                    remove(key);
                };
                const job = await trial.app.accept("delete", trial.selection, input("already settled"));
                await assert.rejects(job.result, /interrupted before removing the acknowledgment/);
                storage.removeItem = remove;
                const item = await h.nft.getRequest(job.requestId);
                assert.equal(item.phase, 3n);
                assert.equal(item.imageCleanup, 3n);
                assert.equal(item.metadataCleanup, 3n);
                assert.equal(h.effects.unpin, 2);
                assert.ok([...h.local].some(([key, value]) => key.includes(`:unpin:${job.requestId}:`) && value === "acknowledged"));
                h.newSession();
                await (await h.connect(true)).recoverOnStartup();
                assert.equal(h.effects.unpin, 2);
                assert.equal(await h.nft.activeRequestByToken(trial.tokenId), ethers.ZeroHash);
                assert.equal(h.pins.size, 0);
                assert.ok(![...h.local.keys()].some(key => key.includes(`:unpin:${job.requestId}:`)));
            } finally { await h.stop(); }
        });

        it("keeps an Unpin reserved with missing, corrupt, older or dispatched evidence", async function () {
            const h = await harness();
            try {
                const trial = await prepareCompensationTrial(h, "update");
                const storage = localStorage;
                const set = storage.setItem.bind(storage);
                storage.setItem = (key, value) => {
                    if (key.includes(":unpin:") && value === "dispatched") throw new Error("interrupted before dispatch record");
                    set(key, value);
                };
                const job = await trial.app.accept("delete", trial.selection, input("check evidence"));
                await assert.rejects(job.result, /interrupted before dispatch record/);
                storage.setItem = set;
                const item = await h.nft.getRequest(job.requestId);
                const entry = [...h.local.keys()].find(key => key.includes(`:unpin:${job.requestId}:`))!;
                const proof = h.local.get(entry)!;
                h.newSession();
                const recovery = await h.connect(true);
                for (const raw of [null, "{invalid", "arming", "dispatched", JSON.stringify({ ...JSON.parse(proof), epoch: "0" }),
                    JSON.stringify({ ...JSON.parse(proof), attempt: ethers.id("unrelated attempt") })]) {
                    if (raw === null) h.local.delete(entry);
                    else h.local.set(entry, raw);
                    await assert.rejects(recovery.recoverOnStartup(), /Unpinの送信結果が不明/);
                    assert.equal(h.effects.unpin, 0);
                    assert.equal(await h.nft.cidCleanupLock(item.metadataCID), job.requestId);
                    assert.equal(await h.nft.activeRequestByToken(trial.tokenId), job.requestId);
                }
                h.local.set(entry, proof);
                await recovery.recoverOnStartup();
                assert.equal(h.effects.unpin, 2);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
            } finally { await h.stop(); }
        });

        for (const reference of ["current", "historical", "pending", "external"] as const) {
            it(`protects a ${reference} shared CID while recovering Delete`, async function () {
                const h = await harness();
                try {
                    const app = await h.connect();
                    h.faults.serveGateway = true;
                    const shared = input("shared Delete image");
                    const tokenId = 407n;
                    const target = await app.accept("create", null, shared, undefined, { tokenId });
                    await target.result;
                    const { imageCID, metadataCID } = await h.nft.getRequest(target.requestId);
                    if (reference === "current" || reference === "historical") {
                        const other = await app.accept("create", null, { ...shared, name: "other metadata" }, undefined, { tokenId: 408n });
                        await other.result;
                        if (reference === "historical") {
                            await (await app.accept("update", { id: 408n, version: 1n }, input("later content"))).result;
                        }
                    } else if (reference === "pending") {
                        const [other] = await ethers.getSigners();
                        await (await h.nft.connect(other).prepare(ethers.id("pending Delete reference"), 0, 408n, 0, other.address,
                            "bafkother", imageCID)).wait();
                    } else h.pins.add(imageCID);
                    const before = h.pins.size;
                    interruptBeforeTransaction(h.wallet, h.nft.interface.getFunction("reserveCleanup")!.selector,
                        "interrupted before reservation");
                    const job = await app.accept("delete", { id: tokenId, version: 1n }, input("delete shared"));
                    await assert.rejects(job.result, /interrupted before reservation/);
                    assert.equal(h.effects.unpin, 0);
                    h.newSession();
                    const recovery = await h.connect(true);
                    if (reference === "pending") await assert.rejects(recovery.recoverOnStartup(), /Busy/);
                    else await recovery.recoverOnStartup();
                    assert.equal(h.effects.unpin, reference === "external" ? 2 : 1);
                    assert.equal(h.pins.size, before - h.effects.unpin);
                    assert.equal((await h.nft.getManagedState(tokenId)).deleted, true);
                    const item = await h.nft.getRequest(job.requestId);
                    assert.equal(item.metadataCleanup, 3n);
                    assert.equal(item.phase, reference === "pending" ? 2n : 3n);
                    assert.equal(await h.nft.activeRequestByToken(tokenId), reference === "pending" ? job.requestId : ethers.ZeroHash);
                    assert.deepEqual([...(await h.nft.getCIDReferences(metadataCID))], [0n, 0n]);
                    assert.equal(h.removedPins.includes(imageCID), false);
                    assert.equal(await (await fetch(`${h.endpoint}/ipfs/${imageCID}`)).text(), "shared Delete image");
                    if (reference === "external") assert.ok(h.pins.has(imageCID));
                    if (reference === "pending") assert.equal(await h.nft.pendingCIDReferences(imageCID), 1n);
                } finally { await h.stop(); }
            });
        }
    });

    describe("Create and Update compensation", function () {
        for (const reference of ["active NFT", "update history", "pending request", "external pin"] as const) {
            it(`preserves an image used by an ${reference} during compensation`, async function () {
                const h = await harness();
                const provider = h.wallet.provider!;
                const estimate = provider.estimateGas.bind(provider);
                try {
                    const app = await h.connect();
                    h.faults.serveGateway = true;
                    const sharedContent = input("shared image");
                    const tokenId = 302n;
                    const seed = await app.accept("create", null, sharedContent, undefined, { tokenId });
                    await seed.result;
                    const { imageCID, metadataCID } = await h.nft.getRequest(seed.requestId);
                    if (reference === "update history") {
                        await (await app.accept("update", { id: tokenId, version: 1n }, input("replacement image"))).result;
                    } else if (reference === "pending request" || reference === "external pin") {
                        await (await app.accept("delete", { id: tokenId, version: 1n }, input("delete"))).result;
                    }
                    const pinsBefore = new Set(h.pins);
                    if (reference === "external pin") h.pins.add(imageCID);
                    const unpinsBefore = h.effects.unpin;
                    const commit = h.nft.interface.getFunction("commit")!.selector;
                    const otherRequest = ethers.id("other pending image");
                    provider.estimateGas = async tx => {
                        if (typeof tx.data === "string" && tx.data.startsWith(commit)) {
                            if (reference === "pending request") {
                                const [other] = await ethers.getSigners();
                                await (await h.nft.connect(other).prepare(otherRequest, 0, 303n, 0, other.address,
                                    metadataCID, imageCID)).wait();
                            }
                            throw Object.assign(new Error("commit rejected"), { code: "CALL_EXCEPTION" });
                        }
                        return estimate(tx);
                    };
                    const work = await app.accept("create", null, { ...sharedContent, name: "different metadata" },
                        undefined, { tokenId: 304n });
                    await assert.rejects(work.result, reference === "pending request" ? /Busy/ : /commit rejected/);
                    const item = await h.nft.getRequest(work.requestId);
                    assert.equal(item.imageCID, imageCID);
                    assert.equal(item.metadataCleanup, 3n);
                    assert.equal((await h.nft.getManagedState(work.tokenId)).owner, ethers.ZeroAddress);
                    const [active, retained] = await h.nft.getCIDReferences(imageCID);
                    if (reference === "pending request") {
                        assert.equal(h.effects.unpin - unpinsBefore, 1);
                        assert.equal(await h.nft.pendingCIDReferences(imageCID), 1n);
                        assert.equal((await h.nft.getRequest(otherRequest)).phase, 1n);
                        assert.equal(item.imageCleanup, 0n);
                        assert.equal(item.phase, 2n);
                        assert.equal(await h.nft.activeRequestByToken(work.tokenId), work.requestId);
                        assert.equal(h.pins.size, 1);
                    } else {
                        assert.equal(item.phase, 4n);
                        assert.equal(await h.nft.activeRequestByToken(work.tokenId), ethers.ZeroHash);
                        if (reference === "external pin") {
                            assert.equal(h.effects.unpin - unpinsBefore, 2);
                            assert.deepEqual(h.pins, new Set([imageCID]));
                        } else {
                            assert.equal(h.effects.unpin - unpinsBefore, 1);
                            assert.deepEqual(h.pins, pinsBefore);
                            assert.equal(reference === "active NFT" ? active : retained, 1n);
                            assert.equal((await fetch(`${h.endpoint}/ipfs/${metadataCID}`)).ok, true);
                        }
                    }
                    assert.equal(h.removedPins.includes(imageCID), false);
                    assert.equal(await (await fetch(`${h.endpoint}/ipfs/${imageCID}`)).text(), "shared image");
                } finally { provider.estimateGas = estimate; await h.stop(); }
            });
        }

        it("aborts after the initial pin lookup fails before IPFS writes", async function () {
            const h = await harness();
            try {
                const trial = await prepareCompensationTrial(h, "create");
                let failed = false;
                h.setKuboFault((url, _req, res) => {
                    if (!url.pathname.endsWith("/pin/ls") || failed) return false;
                    failed = true;
                    res.writeHead(403).end("EACCES: pin lookup rejected");
                    return true;
                });
                const work = await trial.app.accept("create", null, input("before upload"), undefined, { tokenId: trial.tokenId });
                await assert.rejects(work.result, /pin lookup rejected/);
                assert.equal(h.effects.add, 0);
                assert.equal(h.effects.pin, 0);
                await assertCompensated(h, trial, work.requestId, 0);
            } finally { await h.stop(); }
        });

        it("compensates when the signed commit cannot be recorded before broadcast", async function () {
            const h = await harness();
            try {
                const trial = await prepareCompensationTrial(h, "create");
                const store = localStorage.setItem.bind(localStorage);
                localStorage.setItem = (key, value) => {
                    if (key.endsWith(":managed-send") && JSON.parse(value).method === "commit") {
                        throw new Error("commit record could not be saved");
                    }
                    store(key, value);
                };
                const work = await trial.app.accept("create", null, input("not dispatched"), undefined, { tokenId: trial.tokenId });
                await assert.rejects(work.result, /commit record could not be saved/);
                const fault = await h.observation();
                assert.equal(fault.outcome, "not-sent");
                assert.equal(fault.hash, undefined);
                await assertCompensated(h, trial, work.requestId, 2);
            } finally { await h.stop(); }
        });

        for (const operation of ["create", "update"] as const) {
            it(`compensates the acknowledged image after ${operation} metadata save fails`, async function () {
                const h = await harness();
                try {
                    const trial = await prepareCompensationTrial(h, operation);
                    let saves = 0;
                    const previousPins = h.effects.pin;
                    h.setKuboFault((url, _req, res) => {
                        if (!url.pathname.endsWith("/add") || url.searchParams.get("only-hash") === "true" || ++saves !== 2) return false;
                        assert.equal(h.effects.pin, previousPins + 1);
                        res.writeHead(500).end("ENOSPC: metadata save failed");
                        return true;
                    });
                    const work = await trial.app.accept(operation, trial.selection, input("partial data"), undefined, { tokenId: trial.tokenId });
                    await assert.rejects(work.result, /metadata save failed/);
                    assert.equal(saves, 2);
                    await assertCompensated(h, trial, work.requestId, 1);
                } finally { await h.stop(); }
            });

            for (const stage of ["build", "estimate", "sign"] as const) {
                it(`compensates ${operation} after an unsent commit fails at ${stage}`, async function () {
                    const h = await harness();
                    const provider = h.wallet.provider!;
                    const broadcast = provider.broadcastTransaction.bind(provider);
                    try {
                        const trial = await prepareCompensationTrial(h, operation);
                        const { Interface } = await import("../../frontend/node_modules/ethers/lib.esm/ethers.js");
                        const restore = failBeforeCommitSend(h, stage, Interface.prototype);
                        let sentCommits = 0;
                        provider.broadcastTransaction = async signed => {
                            if (h.nft.interface.parseTransaction({ data: ethers.Transaction.from(signed).data })?.name === "commit") sentCommits++;
                            return broadcast(signed);
                        };
                        try {
                            const work = await trial.app.accept(operation, trial.selection, input("rejected data"), undefined, { tokenId: trial.tokenId });
                            await assert.rejects(work.result, /commit (construction rejected|estimate reverted|signature rejected)/);
                            assert.equal((await h.observation()).outcome, "not-sent");
                            assert.equal(sentCommits, 0);
                            await assertCompensated(h, trial, work.requestId, 2);
                        } finally { restore(); }
                    } finally { provider.broadcastTransaction = broadcast; await h.stop(); }
                });
            }

            it(`compensates ${operation} when an unsent commit fails during resume`, async function () {
                const h = await harness();
                try {
                    const trial = await prepareCompensationTrial(h, operation);
                    holdCommit(h);
                    const work = await trial.app.accept(operation, trial.selection, input("resumed data"), undefined, { tokenId: trial.tokenId });
                    await assert.rejects(work.result, /commit broadcast result unknown/);
                    // Consume the original nonce so resume can prepare a fresh commit.
                    await (await h.wallet.sendTransaction({ to: h.wallet.address, value: 0n })).wait();
                    const { Interface } = await import("../../frontend/node_modules/ethers/lib.esm/ethers.js");
                    const restore = failBeforeCommitSend(h, "sign", Interface.prototype);
                    try {
                        await assert.rejects(trial.app.resumeManaged(), /commit signature rejected/);
                        assert.equal((await h.observation()).outcome, "not-sent");
                        await assertCompensated(h, trial, work.requestId, 2);
                    } finally { restore(); }
                } finally { await h.stop(); }
            });

            for (const recovery of ["receipt", "lost response", "resume"] as const) {
                it(`compensates a mined ${operation} revert via ${recovery}`, async function () {
                    const h = await harness();
                    const provider = h.wallet.provider!;
                    const broadcast = provider.broadcastTransaction.bind(provider);
                    const receipt = provider.getTransactionReceipt.bind(provider);
                    try {
                        const trial = await prepareCompensationTrial(h, operation);
                        const selector = h.nft.interface.getFunction("commit")!.selector;
                        const populate = h.wallet.populateTransaction.bind(h.wallet);
                        h.wallet.populateTransaction = tx => populate(
                            typeof tx.data === "string" && tx.data.startsWith(selector) ? { ...tx, gasLimit: 1_000_000n } : tx);
                        const [operator] = await ethers.getSigners();
                        if (operation === "update") await (await h.nft.connect(h.wallet).approve(operator.address, trial.tokenId)).wait();
                        let commitHash = "";
                        let commits = 0;
                        let hideReceipt = recovery === "resume";
                        provider.getTransactionReceipt = hash => hash === commitHash && hideReceipt ? Promise.resolve(null) : receipt(hash);
                        provider.broadcastTransaction = async signed => {
                            if (!ethers.Transaction.from(signed).data.startsWith(selector)) return broadcast(signed);
                            commits++;
                            if (operation === "update") {
                                await (await h.nft.connect(operator).transferFrom(h.wallet.address, operator.address, trial.tokenId)).wait();
                            }
                            await ethers.provider.send("evm_setAutomine", [false]);
                            try {
                                const sent = await broadcast(signed);
                                commitHash = sent.hash;
                                await ethers.provider.send("evm_mine", []);
                                if (recovery !== "receipt") throw new Error("commit response lost after mining");
                                return sent;
                            } finally { await ethers.provider.send("evm_setAutomine", [true]); }
                        };
                        const data = input("reverted new data");
                        // ManagedMiddleware itself is not an ERC721 receiver. safeMint reverts on commit.
                        if (operation === "create") data.recipient = await h.nft.getAddress();
                        const work = await trial.app.accept(operation, trial.selection, data, undefined, { tokenId: trial.tokenId });
                        if (recovery === "resume") {
                            await assert.rejects(work.result, /commit response lost/);
                            assert.equal((await h.observation()).result, "held");
                            assert.equal(h.effects.unpin, 0);
                            hideReceipt = false;
                            await assert.rejects(trial.app.resumeManaged(), /チェーン取引が拒否/);
                        } else {
                            await assert.rejects(work.result, /チェーン取引が拒否/);
                        }
                        assert.equal((await receipt(commitHash))?.status, 0);
                        assert.equal((await h.observation()).outcome, "failed");
                        assert.equal(commits, 1);
                        await assertCompensated(h, trial, work.requestId, 2);
                    } finally { provider.getTransactionReceipt = receipt; provider.broadcastTransaction = broadcast; await h.stop(); }
                });
            }

            it(`holds ${operation} data when the commit result is still unknown`, async function () {
                const h = await harness();
                try {
                    const trial = await prepareCompensationTrial(h, operation);
                    holdCommit(h);
                    const work = await trial.app.accept(operation, trial.selection, input("unknown data"), undefined, { tokenId: trial.tokenId });
                    await assert.rejects(work.result, /commit broadcast result unknown/);
                    const item = await h.nft.getRequest(work.requestId);
                    assert.equal((await h.observation()).result, "held");
                    assert.equal(item.phase, 1n);
                    assert.equal(await h.nft.activeRequestByToken(trial.tokenId), work.requestId);
                    assert.equal(h.effects.unpin, 0);
                    assert.equal(h.pins.size, trial.pins.size + 2);
                    assert.equal((await h.nft.getManagedState(trial.tokenId)).version, trial.selection?.version ?? 0n);
                    if (trial.selection) assert.equal((await trial.app.list())[0].uri, trial.selection.uri);
                } finally { await h.stop(); }
            });
        }
    });

    it("compensates immediately when acknowledged IPFS data cannot be read before commit", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.faults.unreadable = true;
            const accepted = await app.accept("create", null, input("unreadable"), undefined, { tokenId: 9n });
            await assert.rejects(accepted.result, /missing block|Not Found/);
            assert.equal(await h.nft.totalSupply(), 0n);
            assert.equal((await h.nft.getRequest(accepted.requestId)).phase, 4n);
            assert.equal(h.effects.unpin, 2);
            await (await h.connect()).recoverOnStartup();
            assert.equal(h.effects.unpin, 2);
        } finally { await h.stop(); }
    });

    it("preserves a managed operation result when the screen refresh also fails", async function () {
        const h = await harness();
        try {
            const { runWithRefresh } = await h.screen();
            const app = await h.connect();
            const reports: unknown[] = [];
            const refreshError = Error("list retrieval failed");
            const refresh = async () => { throw refreshError; };
            h.faults.unreadable = true;
            const failed = await app.accept("create", null, input("unreadable with refresh"));
            await assert.rejects(runWithRefresh(async () => { await failed.result; }, refresh, (error: unknown) => reports.push(error)),
                (error: Error & { observation?: { requestId: string; source: string; result: string } }) => {
                    assert.equal(error.observation?.requestId, failed.requestId);
                    assert.equal(error.observation?.source, "ipfs");
                    assert.equal(error.observation?.result, "compensated");
                    return true;
                });
            h.faults.unreadable = false;
            const success = await app.accept("create", null, input("successful with refresh"));
            await runWithRefresh(async () => { assert.equal(await success.result, "complete"); }, refresh, (error: unknown) => reports.push(error));
            assert.deepEqual(reports, [refreshError, refreshError]);
            assert.equal((await h.nft.getRequest(failed.requestId)).phase, 4n);
            assert.equal((await h.nft.getRequest(success.requestId)).phase, 3n);
            assert.equal(await h.nft.totalSupply(), 1n);
            assert.equal(h.effects.add, 4);
            assert.equal(h.effects.unpin, 2);
        } finally { await h.stop(); }
    });

    it("checks the old CID under the NFT lock before writing updated content", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const call = provider.call.bind(provider);
        try {
            const app = await h.connect();
            const tokenId = 10n;
            await (await app.accept("create", null, input("initial"), undefined, { tokenId })).result;
            const oldCID = await h.nft.getLatestCID(tokenId);
            const startingWrites = h.effects.add;
            const selector = h.nft.interface.getFunction("getLatestCID")!.selector;
            let locked = ethers.ZeroHash;
            let writesAtCheck = -1;
            provider.call = async request => {
                if (typeof request.data === "string" && request.data.startsWith(selector)) {
                    locked = await h.nft.activeRequestByToken(tokenId);
                    writesAtCheck = h.effects.add;
                    return h.nft.interface.encodeFunctionResult("getLatestCID", [""]);
                }
                return call(request);
            };
            const update = await app.accept("update", { id: tokenId, version: 1n }, input("new content"));
            await assert.rejects(update.result, /更新前のNFT状態とCIDを確認できません/);
            provider.call = call;
            assert.equal(locked, update.requestId);
            assert.equal(writesAtCheck, startingWrites);
            assert.equal(h.effects.add, startingWrites);
            assert.equal(await h.nft.getLatestCID(tokenId), oldCID);
            assert.equal((await h.nft.getManagedState(tokenId)).version, 1n);
            assert.equal(await h.nft.activeRequestByToken(tokenId), ethers.ZeroHash);
        } finally {
            provider.call = call;
            await h.stop();
        }
    });

    it("recovers an update to a higher requested version and rejects a rollback", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const tokenId = 12n;
            await (await app.accept("create", null, input("version one"), undefined, { tokenId })).result;
            const oldCID = await h.nft.getLatestCID(tokenId);
            await assert.rejects(app.accept("update", { id: tokenId, version: 1n }, input("same version"),
                undefined, { targetVersion: 1n }), /バージョン/);
            interruptBeforeTransaction(h.wallet, h.nft.interface.getFunction("confirmCommit")!.selector,
                "stopped before commit confirmation");
            const update = await app.accept("update", { id: tokenId, version: 1n }, input("version four"),
                undefined, { targetVersion: 4n });
            await assert.rejects(update.result, /stopped before commit confirmation/);
            assert.equal(await h.nft.updateTargetVersion(update.requestId), 4n);
            assert.equal((await h.nft.getManagedState(tokenId)).version, 4n);
            const notices: unknown[][] = [];
            await app.resumeManaged(false, undefined, (...notice: unknown[]) => notices.push(notice));
            assert.deepEqual(notices, [[update.requestId, "update", 3n]]);
            assert.equal((await h.nft.getRequest(update.requestId)).phase, 3n);
            assert.equal((await h.nft.getCIDReferences(oldCID)).retained, 1n);

            const before = h.effects.add;
            await assert.rejects(app.accept("update", { id: tokenId, version: 4n }, input("rollback"),
                undefined, { targetVersion: 3n }), /バージョン/);
            assert.equal(h.effects.add, before);
            assert.equal((await h.nft.getManagedState(tokenId)).version, 4n);
        } finally { await h.stop(); }
    });

    it("checks explicitly requested versions against independent current versions 1 and 3", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.faults.serveGateway = true;
            let tokenId = 100n;
            for (const [current, target] of [[1n, 1n], [1n, 2n], [1n, 3n], [3n, 1n], [3n, 2n], [3n, 3n], [3n, 4n]]) {
                const id = tokenId++;
                await (await app.accept("create", null, input("initial"), undefined, { tokenId: id })).result;
                if (current === 3n) {
                    await (await app.accept("update", { id, version: 1n }, input("version three"),
                        undefined, { targetVersion: current })).result;
                }
                const oldCID = await h.nft.getLatestCID(id);
                const adds = h.effects.add;
                const nonce = await h.wallet.getNonce();
                const update = app.accept("update", { id, version: current }, input("requested content"),
                    undefined, { targetVersion: target });
                if (target <= current) {
                    await assert.rejects(update, /バージョン/);
                    assert.equal(await h.wallet.getNonce(), nonce);
                    assert.equal(h.effects.add, adds);
                    assert.equal((await h.nft.getManagedState(id)).version, current);
                    assert.equal(await h.nft.getLatestCID(id), oldCID);
                    continue;
                }
                const accepted = await update;
                await accepted.result;
                const cid = await h.nft.getLatestCID(id);
                assert.equal(await h.nft.updateTargetVersion(accepted.requestId), target);
                assert.equal((await h.nft.getManagedState(id)).version, target);
                assert.notEqual(cid, oldCID);
                assert.equal(await h.nft.tokenURI(id), "ipfs://" + cid);
                const read = (await app.list()).find(item => item.id === id)!;
                assert.equal(read.uri, "ipfs://" + cid);
                assert.equal(read.version, target);
                assert.equal(read.name, "requested content");
                assert.equal(read.metadataUnavailable, false);
            }
        } finally { await h.stop(); }
    });

    it("uses current version and CID even when the selected NFT was read at an older version", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const id = 120n;
            const selection = { id, version: 1n };
            await (await app.accept("create", null, input("initial"), undefined, { tokenId: id })).result;
            await (await app.accept("update", selection, input("third"), undefined, { targetVersion: 3n })).result;
            const currentCID = await h.nft.getLatestCID(id);
            await assert.rejects(app.accept("update", selection, input("late second"),
                undefined, { targetVersion: 2n }), /バージョン/);
            assert.equal(await h.nft.getLatestCID(id), currentCID);
            assert.equal((await h.nft.getManagedState(id)).version, 3n);

            const provider = h.wallet.provider!;
            const call = provider.call.bind(provider);
            const selector = h.nft.interface.getFunction("getLatestCID")!.selector;
            let previousCID: string | undefined;
            const adds = h.effects.add;
            provider.call = async request => {
                const result = await call(request);
                if (previousCID === undefined && typeof request.data === "string" && request.data.startsWith(selector)) {
                    assert.equal(h.effects.add, adds);
                    assert.notEqual(await h.nft.activeRequestByToken(id), ethers.ZeroHash);
                    [previousCID] = h.nft.interface.decodeFunctionResult("getLatestCID", result);
                }
                return result;
            };
            try {
                await (await app.accept("update", selection, input("fourth"), undefined, { targetVersion: 4n })).result;
            } finally { provider.call = call; }
            assert.equal(previousCID, currentCID);
            assert.equal((await h.nft.getManagedState(id)).version, 4n);
            assert.equal((await h.nft.getCIDReferences(currentCID)).retained, 1n);

            const omitted = await app.accept("update", selection, input("fifth"));
            await omitted.result;
            assert.equal(await h.nft.updateTargetVersion(omitted.requestId), 5n);
            assert.equal((await h.nft.getManagedState(id)).version, 5n);
        } finally { await h.stop(); }
    });

    for (const target of [2n, 4n, undefined]) {
        it(`keeps queued target ${target ?? "omitted (2)"} fixed after version three commits`, async function () {
            const h = await harness();
            let release = () => {};
            try {
                const app = await h.connect();
                const id = 121n;
                const selection = { id, version: 1n };
                await (await app.accept("create", null, input("initial"), undefined, { tokenId: id })).result;
                const oldUri = (await app.list())[0].uri;
                const before = h.effects.add;
                let reached = () => {};
                const blocked = new Promise<void>(resolve => { reached = resolve; });
                const gate = new Promise<void>(resolve => { release = resolve; });
                const populate = h.wallet.populateTransaction.bind(h.wallet);
                const commit = h.nft.interface.getFunction("commit")!.selector;
                h.wallet.populateTransaction = async request => {
                    if (typeof request.data === "string" && request.data.startsWith(commit)) {
                        h.wallet.populateTransaction = populate;
                        reached();
                        await gate;
                    }
                    return populate(request);
                };
                const first = await app.accept("update", selection, input("third"), undefined, { targetVersion: 3n });
                await Promise.race([blocked, first.result]);
                assert.equal(await h.nft.activeRequestByToken(id), first.requestId);
                assert.equal(h.effects.add, before + 2);
                assert.equal((await app.list())[0].uri, oldUri);
                const waiting: boolean[] = [];
                const next = await app.accept("update", selection, input("queued"),
                    value => waiting.push(value), { targetVersion: target });
                assert.deepEqual(waiting, [true]);
                const journal = JSON.parse(h.local.get((await h.localKey()) + ":waiting")!);
                assert.equal(journal.find((item: { requestId: string }) => item.requestId === next.requestId).targetVersion,
                    String(target ?? 2n));
                assert.equal((await h.nft.getRequest(next.requestId)).phase, 0n);
                release();
                await first.result;
                if (target === 4n) {
                    await next.result;
                    assert.equal(await h.nft.updateTargetVersion(next.requestId), 4n);
                    assert.equal((await h.nft.getManagedState(id)).version, 4n);
                    assert.equal(h.effects.add, before + 4);
                } else {
                    await assert.rejects(next.result, /バージョン/);
                    assert.equal((await h.nft.getRequest(next.requestId)).phase, 0n);
                    assert.equal((await h.nft.getManagedState(id)).version, 3n);
                    assert.equal(h.effects.add, before + 2);
                }
                assert.deepEqual(waiting, [true, false]);
                assert.notEqual((await app.list())[0].uri, oldUri);
                assert.equal(await h.nft.activeRequestByToken(id), ethers.ZeroHash);
            } finally { release(); await h.stop(); }
        });
    }

    it("reads the old version until a pending update is mined and then reads the new IPFS data", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const broadcast = provider.broadcastTransaction.bind(provider);
        try {
            const app = await h.connect();
            h.faults.serveGateway = true;
            const id = 122n;
            await (await app.accept("create", null, input("old data"), undefined, { tokenId: id })).result;
            const [prior] = await app.list();
            const adds = h.effects.add;
            let readBeforeSave = false;
            h.setKuboFault(async url => {
                if (!readBeforeSave && url.pathname.endsWith("/add") && url.searchParams.get("only-hash") !== "true") {
                    const [beforeSave] = await app.list();
                    assert.equal(h.effects.add, adds);
                    assert.equal(beforeSave.version, prior.version);
                    assert.equal(beforeSave.uri, prior.uri);
                    readBeforeSave = true;
                }
                return false;
            });
            const commit = h.nft.interface.getFunction("commit")!.selector;
            let broadcasted = () => {};
            const pending = new Promise<void>(resolve => { broadcasted = resolve; });
            provider.broadcastTransaction = async signed => {
                const tx = ethers.Transaction.from(signed);
                if (!tx.data.startsWith(commit)) return broadcast(signed);
                assert.equal(h.effects.add, adds + 2);
                assert.equal((await app.list())[0].uri, prior.uri);
                await ethers.provider.send("evm_setAutomine", [false]);
                const sent = await broadcast(signed);
                assert.equal(await provider.getTransactionReceipt(sent.hash), null);
                broadcasted();
                return sent;
            };

            const update = await app.accept("update", prior, input("new data"), undefined, { targetVersion: 3n });
            await Promise.race([pending, update.result]);
            const [unconfirmed] = await app.list();
            assert.equal(unconfirmed.version, 1n);
            assert.equal(unconfirmed.uri, prior.uri);
            assert.equal(unconfirmed.name, "old data");
            await ethers.provider.send("evm_mine", []);
            await ethers.provider.send("evm_setAutomine", [true]);
            await update.result;
            const [confirmed] = await app.list();
            assert.equal(confirmed.version, 3n);
            assert.notEqual(confirmed.uri, prior.uri);
            assert.equal(confirmed.uri, "ipfs://" + await h.nft.getLatestCID(id));
            assert.equal(confirmed.name, "new data");
            assert.equal(readBeforeSave, true);
            assert.equal((await h.nft.getCIDReferences(prior.uri.slice(7))).retained, 1n);
            assert.equal(h.pins.size, 4);
        } finally {
            provider.broadcastTransaction = broadcast;
            await ethers.provider.send("evm_setAutomine", [true]);
            await h.stop();
        }
    });

    it("observes real RPC call failures with A1, A3 and C3, without carrying them into a successful retry", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const call = provider.call.bind(provider);
        try {
            const app = await h.connect();
            const selector = h.nft.interface.getFunction("protocolRevision")!.selector;
            let failures = 2;
            let attempt = 0;
            provider.call = async tx => {
                if (typeof tx.data === "string" && tx.data.startsWith(selector) && failures > 0) {
                    failures--;
                    throw Object.assign(new Error(`RPC timed out ${++attempt}`), { code: "TIMEOUT" });
                }
                return call(tx);
            };
            const failed = await app.accept("create", null, input("rpc timeout"), undefined, { tokenId: 200n });
            await assert.rejects(failed.result, /RPC timed out 2/);
            const fault = await h.observation();
            assert.deepEqual(fault.events.sort(), ["A1", "A3", "C3"]);
            assert.equal(fault.requestId, failed.requestId);
            assert.equal(fault.tokenId, "200");
            assert.equal(fault.operation, "create");
            assert.equal(fault.rpc, "protocolRevision");
            assert.equal(fault.phase, "preflight");
            assert.equal(fault.hash, undefined);
            assert.equal(fault.retry.limit, 1);
            assert.equal(fault.retry.count, 1);
            assert.deepEqual(fault.classification, { kind: "retry-exhausted", action: "propagate" });
            assert.deepEqual(fault.retry.attempts.map((entry: { message: string }) => entry.message),
                ["RPC timed out 1", "RPC timed out 2"]);

            failures = 1;
            const valid = await app.accept("create", null, input("retry succeeds"), undefined, { tokenId: 201n });
            await valid.result;
            assert.equal(failures, 0);
            assert.equal(await h.nft.totalSupply(), 1n);
            assert.equal(await h.observation(), null);
            assert.equal((await h.nft.getRequest(failed.requestId)).phase, 0n);
            assert.equal((await h.nft.getRequest(valid.requestId)).phase, 3n);
        } finally { provider.call = call; await h.stop(); }
    });

    for (const failure of ["socket", "timeout", "storage", "permission"] as const) {
        it(`observes the original Kubo ${failure} at the image pin boundary`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                let pinAttempts = 0;
                h.setKuboFault((url, req, res) => {
                    if (!url.pathname.endsWith("/dag/put")) return false;
                    pinAttempts++;
                    if (failure === "socket") req.socket.destroy();
                    else if (failure !== "timeout") res.writeHead(failure === "storage" ? 500 : 400, {
                        "content-type": "application/json",
                    }).end(JSON.stringify({ Message: failure === "storage" ? "ENOSPC: no space left on device" : "EACCES: permission denied" }));
                    // The timeout case intentionally leaves the socket open for the real client deadline.
                    return true;
                });
                const job = await app.accept("create", null, input("image pin " + failure));
                await assert.rejects(job.result, (error: Error & { observation?: {
                    requestId: string; source: string; step: string; phase: string; result: string;
                    causes: { status?: number; message: string }[];
                } }) => {
                    assert.match(error.message, /保持要求/);
                    const observed = error.observation!;
                    assert.equal(observed.requestId, job.requestId);
                    assert.equal(observed.source, "ipfs");
                    assert.equal(observed.step, "pin-image");
                    assert.equal(observed.phase, "upload");
                    assert.equal(observed.result, "held");
                    if (failure === "storage" || failure === "permission") {
                        assert.ok(observed.causes.some(cause => cause.status === (failure === "storage" ? 500 : 400)
                            && /ENOSPC|EACCES/.test(cause.message)));
                    }
                    return true;
                });
                const fault = await h.observation();
                assert.ok(fault.events.includes(failure === "socket" || failure === "timeout" ? "A2" : "B3"));
                assert.equal(fault.step, "pin-image");
                assert.equal(fault.phase, "upload");
                assert.equal(fault.rpc, "dag/put");
                assert.equal(fault.requestId, job.requestId);
                assert.equal(fault.outcome, "unknown");
                assert.deepEqual(fault.classification, {
                    kind: failure === "socket" || failure === "timeout" ? "temporary" : "permanent",
                    outcome: "unknown", action: "reconcile",
                });
                assert.equal(fault.cid, (await h.nft.getRequest(job.requestId)).imageCID);
                assert.equal(await h.nft.totalSupply(), 0n);
                assert.equal(pinAttempts, 1);
                const cause = fault.causes[1];
                if (failure === "storage" || failure === "permission") {
                    assert.equal(cause.status, failure === "storage" ? 500 : 400);
                    assert.match(cause.message, /ENOSPC|EACCES/);
                } else {
                    assert.match(fault.causes.map((x: { message: string }) => x.message).join(" "), /timeout|timed out|fetch failed/i);
                }
            } finally { await h.stop(); }
        });
    }

    it("observes repeated IPFS failures and retry exhaustion for the exact save stage", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            let writes = 0;
            h.setKuboFault((url, _req, res) => {
                if (!url.pathname.endsWith("/add") || url.searchParams.get("only-hash") === "true") return false;
                if (++writes === 1) return false;
                res.writeHead(502).end("temporary gateway failure " + writes);
                return true;
            });
            const job = await app.accept("create", null, input("metadata networking"));
            await assert.rejects(job.result, /temporary gateway failure 3/);
            const fault = await h.observation();
            assert.deepEqual(fault.events.sort(), ["A3", "C3"]);
            assert.equal(fault.step, "save-metadata");
            assert.equal(fault.retry.count, 1);
            assert.deepEqual(fault.retry.attempts.map((x: { status: number }) => x.status), [502, 502]);
            assert.equal(fault.requestId, job.requestId);
            assert.equal(fault.result, "compensated");
            assert.equal(fault.classification.kind, "retry-exhausted");
            assert.equal(h.pins.size, 0);
        } finally { await h.stop(); }
    });

    for (const reason of ["temporary gateway failure", "ENOSPC: no space left on device", "unrecognized response"] as const) {
        it(`uses the cause of HTTP 502 during data save: ${reason}`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                h.faults.serveGateway = true;
                let saves = 0;
                h.setKuboFault((url, _req, res) => {
                    if (!url.pathname.endsWith("/add") || url.searchParams.get("only-hash") === "true" || ++saves !== 1) return false;
                    res.writeHead(502).end(reason);
                    return true;
                });
                const job = await app.accept("create", null, input(reason), undefined, { tokenId: 202n });
                if (reason === "temporary gateway failure") {
                    assert.equal(await job.result, "complete");
                    assert.equal(saves, 3);
                    assert.equal(h.effects.add, 2);
                    assert.equal(h.pins.size, 2);
                    assert.equal(await h.nft.totalSupply(), 1n);
                    assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
                    const [nft] = await app.list();
                    assert.equal(nft.uri, `ipfs://${await h.nft.getLatestCID(202n)}`);
                    assert.equal(nft.name, reason);
                    assert.equal(await h.observation(), null);
                } else {
                    await assert.rejects(job.result, new RegExp(reason));
                    assert.equal(saves, 1);
                    const fault = await h.observation();
                    assert.equal(fault.classification.kind, reason.startsWith("ENOSPC") ? "permanent" : "undefined");
                    assert.equal(fault.outcome, "unknown");
                    assert.equal(fault.retry, undefined);
                    assert.equal(await h.nft.totalSupply(), 0n);
                }
            } finally { await h.stop(); }
        });
    }

    it("classifies IPFS hash failure before a write as unsent", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.setKuboFault((url, _req, res) => {
                if (!url.pathname.endsWith("/add") || url.searchParams.get("only-hash") !== "true") return false;
                res.writeHead(400).end("EACCES: permission denied");
                return true;
            });
            const job = await app.accept("create", null, input("no save"));
            await assert.rejects(job.result, /permission denied/);
            const fault = await h.observation();
            assert.deepEqual(fault.classification, { kind: "permanent", outcome: "not-sent", action: "propagate" });
            assert.equal(h.effects.add, 0);
            assert.equal(h.effects.pin, 0);
            assert.equal((await h.nft.getRequest(job.requestId)).phase, 0n);
        } finally { await h.stop(); }
    });

    for (const badBytes of [false, true]) {
        it(`observes B4 for ${badBytes ? "corrupt returned content" : "a different save CID"}`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                h.setKuboFault((url, _req, res) => {
                    if (badBytes && url.pathname.endsWith("/cat")) {
                        res.end("a substituted block");
                        return true;
                    }
                    if (!badBytes && url.pathname.endsWith("/add") && url.searchParams.get("only-hash") !== "true") {
                        res.end(JSON.stringify({ Hash: "bafkreigh2akiscaildcg4rucuprf2qezryx5mmkvwo3zvduis6xk5blgty", Name: "invalid", Size: "1" }) + String.fromCharCode(10));
                        return true;
                    }
                    return false;
                });
                const job = await app.accept("create", null, input("verify hashes"));
                await assert.rejects(job.result, /一致しません/);
                const fault = await h.observation();
                assert.deepEqual(fault.events, ["B4"]);
                assert.equal(fault.classification.kind, "permanent");
                assert.equal(fault.step, badBytes ? "verify-content" : "save-image");
                assert.equal(fault.expected, fault.cid);
                assert.notEqual(fault.expected, fault.actual);
                assert.equal(await h.nft.totalSupply(), 0n);
                if (badBytes) {
                    assert.equal(fault.result, "compensated");
                    assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
                    assert.equal(h.effects.unpin, 2);
                    assert.equal(h.pins.size, 0);
                }
            } finally { await h.stop(); }
        });
    }

    it("keeps partial compensation, its trigger and the failed Unpin in the recovery record", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.faults.unreadable = true;
            let unpins = 0;
            h.setKuboFault((url, _req, res) => {
                if (!url.pathname.endsWith("/pin/rm") || ++unpins !== 2) return false;
                res.writeHead(400).end("EACCES: permission denied during Unpin");
                return true;
            });
            const job = await app.accept("create", null, input("compensation partial"));
            await assert.rejects(job.result, /permission denied/);
            const fault = await h.observation();
            const item = await h.nft.getRequest(job.requestId);
            assert.deepEqual(fault.events.sort(), ["B3", "C2"]);
            assert.equal(fault.step, "unpin");
            assert.deepEqual(fault.completedCids, [item.metadataCID]);
            assert.deepEqual(fault.remainingCids, [item.imageCID]);
            assert.equal(item.metadataCleanup, 3n);
            assert.equal(item.imageCleanup, 2n);
            const recovery = JSON.parse(h.local.get(`${await h.localKey()}:compensation:${job.requestId}`)!);
            assert.equal(recovery.trigger.step, "verify-content");
            assert.equal(recovery.trigger.requestId, job.requestId);
            assert.equal(recovery.trigger.operation, "create");
            assert.equal(recovery.trigger.tokenId, job.tokenId.toString());
            assert.equal(recovery.fault.step, "unpin");
            assert.equal(recovery.classification.kind, "compensation-failed");
            assert.equal(recovery.classification.action, "reconcile");
            assert.equal(fault.classification.kind, "compensation-failed");
            assert.deepEqual(recovery.fault.events.sort(), fault.events);
            assert.equal(recovery.phase, "pending");
        } finally { await h.stop(); }
    });

    it("recovers only the unsent part of C2 compensation at startup", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.faults.unreadable = true;
            const populate = h.wallet.populateTransaction.bind(h.wallet);
            const markSent = h.nft.interface.getFunction("markCleanupSent")!.selector;
            h.wallet.populateTransaction = async tx => {
                if (h.effects.unpin === 1 && typeof tx.data === "string" && tx.data.startsWith(markSent)) {
                    h.wallet.populateTransaction = populate;
                    throw new Error("stopped before sending the second cleanup transaction");
                }
                return populate(tx);
            };
            const job = await app.accept("create", null, input("resume partial compensation"));
            await assert.rejects(job.result, /stopped before sending/);
            const fault = await h.observation();
            const item = await h.nft.getRequest(job.requestId);
            assert.equal(fault.classification.kind, "compensation-failed");
            assert.ok(fault.events.includes("C2"));
            assert.deepEqual(fault.completedCids, [item.metadataCID]);
            assert.deepEqual(fault.remainingCids, [item.imageCID]);
            assert.equal(h.effects.unpin, 1);
            const results: unknown[][] = [];
            await (await h.connect()).recoverOnStartup((...result: unknown[]) => results.push(result));
            assert.deepEqual(results, [[job.requestId, "create", 4n]]);
            assert.equal(h.effects.unpin, 2);
            assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
            assert.equal(h.pins.size, 0);
        } finally { await h.stop(); }
    });

    for (const [code, event, message] of [
        ["INSUFFICIENT_FUNDS", "B1", "insufficient funds for gas"],
        ["CALL_EXCEPTION", "B2", "execution reverted"],
        ["UNEXPECTED", "C4", "unexpected wallet failure"],
    ] as const) {
        it(`observes ${event} with its original error during transaction construction`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                let attempts = 0;
                h.wallet.populateTransaction = async () => {
                    attempts++;
                    throw Object.assign(new Error(message), { code, data: code === "CALL_EXCEPTION" ? "0x12345678" : undefined });
                };
                const job = await app.accept("create", null, input("estimate " + code));
                await assert.rejects(job.result, (error: Error & { observation?: {
                    requestId: string; step: string; causes: { code?: string }[];
                } }) => {
                    assert.match(error.message, new RegExp(message));
                    assert.equal(error.observation?.requestId, job.requestId);
                    assert.equal(error.observation?.step, "transaction-populate");
                    assert.equal(error.observation?.causes[0].code, code);
                    return true;
                });
                const fault = await h.observation();
                assert.deepEqual(fault.events, [event]);
                assert.equal(fault.step, "transaction-populate");
                assert.equal(fault.outcome, "not-sent");
                assert.equal(fault.causes[0].code, code);
                assert.equal(fault.requestId, job.requestId);
                assert.equal(fault.hash, undefined);
                assert.equal(attempts, 1);
                assert.deepEqual(fault.classification, {
                    kind: event === "C4" ? "undefined" : "permanent", outcome: "not-sent", action: "propagate",
                });
            } finally { await h.stop(); }
        });
    }

    it("does not use an unrelated outbox to classify a preflight failure", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const key = await h.localKey();
            h.setKuboFault((url, _req, res) => {
                if (!url.pathname.endsWith("/id")) return false;
                h.local.set(key + ":managed-send", JSON.stringify({
                    requestId: ethers.id("another request"),
                    hash: ethers.id("another transaction"),
                }));
                res.writeHead(403).end("permission denied");
                return true;
            });
            const job = await app.accept("create", null, input("preflight failure"));
            await assert.rejects(job.result, /permission denied/);
            const fault = await h.observation();
            assert.equal(fault.requestId, job.requestId);
            assert.equal(fault.result, "rejected");
            assert.equal(fault.outcome, undefined);
            assert.equal(fault.hash, undefined);
        } finally { await h.stop(); }
    });

    for (const lastFailsPermanently of [false, true]) {
        it(`compensates after the commit preparation retry ends with ${lastFailsPermanently ? "a revert" : "a timeout"}`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                const populate = h.wallet.populateTransaction.bind(h.wallet);
                const commit = h.nft.interface.getFunction("commit")!.selector;
                let attempts = 0;
                h.wallet.populateTransaction = async request => {
                    if (typeof request.data !== "string" || !request.data.startsWith(commit)) return populate(request);
                    attempts++;
                    if (attempts === 2 && lastFailsPermanently) {
                        throw Object.assign(new Error("execution reverted"), { code: "CALL_EXCEPTION" });
                    }
                    throw Object.assign(new Error("RPC timed out in commit preparation"), { code: "TIMEOUT" });
                };
                const job = await app.accept("create", null, input("commit retry"));
                await assert.rejects(job.result, lastFailsPermanently ? /reverted/ : /RPC timed out/);
                const fault = await h.observation();
                assert.deepEqual(fault.events.sort(), lastFailsPermanently ? ["A1", "B2", "C3"] : ["A1", "A3", "C3"]);
                assert.equal(fault.classification.kind, "retry-exhausted");
                assert.equal(fault.outcome, "not-sent");
                assert.equal(fault.result, "compensated");
                assert.equal(attempts, 2);
                assert.equal(h.effects.unpin, 2);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
                assert.equal(await h.nft.totalSupply(), 0n);
            } finally { await h.stop(); }
        });
    }

    it("observes the actual B2 revert when ownership changes before commit", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const id = 207n;
            await (await app.accept("create", null, input("seed for revert"), undefined, { tokenId: id })).result;
            const populate = h.wallet.populateTransaction.bind(h.wallet);
            const selector = h.nft.interface.getFunction("commit")!.selector;
            const [other] = await ethers.getSigners();
            h.wallet.populateTransaction = async tx => {
                if (typeof tx.data === "string" && tx.data.startsWith(selector)) {
                    h.wallet.populateTransaction = populate;
                    await (await h.nft.connect(h.wallet).transferFrom(h.wallet.address, other.address, id)).wait();
                }
                return populate(tx);
            };
            const job = await app.accept("update", { id, version: 1n }, input("actual rejected call"));
            await assert.rejects(job.result, /Middleware: caller is not the owner/);
            const fault = await h.observation();
            assert.deepEqual(fault.events, ["B2"]);
            assert.equal(fault.requestId, job.requestId);
            assert.equal(fault.tokenId, id.toString());
            assert.equal(fault.phase, "commit");
            assert.ok(fault.causes.some((cause: { message: string }) => cause.message.includes("Middleware: caller is not the owner")));
            assert.equal((await h.nft.getManagedState(id)).version, 1n);
        } finally { await h.stop(); }
    });

    it("uses a mined revert to compensate a failed update without touching the old content", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const broadcast = provider.broadcastTransaction.bind(provider);
        try {
            const app = await h.connect();
            const tokenId = 209n;
            await (await app.accept("create", null, input("original"), undefined, { tokenId })).result;
            const oldCID = await h.nft.getLatestCID(tokenId);
            const [operator] = await ethers.getSigners();
            await (await h.nft.connect(h.wallet).approve(operator.address, tokenId)).wait();
            let minedHash: string | undefined;
            provider.broadcastTransaction = async signed => {
                const tx = h.nft.interface.parseTransaction({ data: ethers.Transaction.from(signed).data });
                if (tx?.name !== "commit") return broadcast(signed);
                await (await h.nft.connect(operator).transferFrom(h.wallet.address, operator.address, tokenId)).wait();
                await ethers.provider.send("evm_setAutomine", [false]);
                try {
                    const submitted = await broadcast(signed);
                    minedHash = submitted.hash;
                    await ethers.provider.send("evm_mine", []);
                    return submitted;
                } finally { await ethers.provider.send("evm_setAutomine", [true]); }
            };
            const job = await app.accept("update", { id: tokenId, version: 1n }, input("reverted update"));
            await assert.rejects(job.result, /チェーン取引が拒否/);
            const fault = await h.observation();
            assert.equal((await provider.getTransactionReceipt(minedHash!))?.status, 0);
            assert.equal(fault.hash, minedHash);
            assert.equal(fault.classification.kind, "permanent");
            assert.equal(fault.outcome, "failed");
            assert.equal(fault.result, "compensated");
            assert.equal((await h.nft.getRequest(job.requestId)).phase, 4n);
            assert.equal(await h.nft.getLatestCID(tokenId), oldCID);
            assert.equal(h.effects.unpin, 2);
        } finally { provider.broadcastTransaction = broadcast; await h.stop(); }
    });

    it("holds an unknown broadcast after receipt lookup exhausts its retry", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const broadcast = provider.broadcastTransaction.bind(provider);
        const receipt = provider.getTransactionReceipt.bind(provider);
        try {
            const app = await h.connect();
            let sent = 0;
            let queried = 0;
            let hash: string | undefined;
            provider.broadcastTransaction = async signed => {
                sent++;
                hash = ethers.keccak256(signed);
                throw Object.assign(new Error("broadcast timed out"), { code: "TIMEOUT" });
            };
            provider.getTransactionReceipt = async value => {
                if (value !== hash) return receipt(value);
                queried++;
                throw Object.assign(new Error("receipt RPC timed out"), { code: "TIMEOUT" });
            };
            const job = await app.accept("create", null, input("unknown broadcast"));
            await assert.rejects(job.result, /receipt RPC timed out/);
            const fault = await h.observation();
            assert.deepEqual(fault.events.sort(), ["A1", "A3", "C3"]);
            assert.deepEqual(fault.prior.events, ["A1"]);
            assert.equal(fault.prior.step, "transaction-send");
            assert.equal(fault.classification.action, "reconcile");
            assert.equal(fault.outcome, "unknown");
            assert.equal(fault.result, "held");
            assert.equal(fault.hash, hash);
            assert.equal(queried, 2);
            assert.equal(sent, 1);
            assert.equal(await h.nft.totalSupply(), 0n);
            assert.equal(h.effects.unpin, 0);
        } finally { provider.getTransactionReceipt = receipt; provider.broadcastTransaction = broadcast; await h.stop(); }
    });

    it("holds a prepared request when its state RPC exhausts the retry", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const call = provider.call.bind(provider);
        try {
            const app = await h.connect();
            const selector = h.nft.interface.getFunction("getRequest")!.selector;
            let attempts = 0;
            provider.call = async tx => {
                if (typeof tx.data === "string" && tx.data.startsWith(selector)) {
                    attempts++;
                    throw Object.assign(new Error("request state RPC timed out"), { code: "TIMEOUT" });
                }
                return call(tx);
            };
            const job = await app.accept("create", null, input("prepared request"));
            await assert.rejects(job.result, /request state RPC timed out/);
            const fault = await h.observation();
            assert.equal(attempts, 2);
            assert.equal(fault.classification.kind, "retry-exhausted");
            assert.equal(fault.classification.action, "reconcile");
            assert.equal(fault.result, "held");
            assert.equal(h.local.get(`${await h.localKey()}:managed-request`), job.requestId);
            assert.equal(h.effects.add, 0);
            provider.call = call;
            assert.equal((await h.nft.getRequest(job.requestId)).phase, 1n);
        } finally { provider.call = call; await h.stop(); }
    });

    for (const operation of ["create", "update"] as const) {
        it(`continues a mined ${operation} after losing the response and retrying its receipt`, async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const broadcast = provider.broadcastTransaction.bind(provider);
            const receipt = provider.getTransactionReceipt.bind(provider);
            try {
                const app = await h.connect();
                const tokenId = 210n;
                if (operation === "update") await (await app.accept("create", null, input("original"), undefined, { tokenId })).result;
                let commits = 0;
                let lookups = 0;
                let hash: string | undefined;
                provider.broadcastTransaction = async signed => {
                    const tx = await broadcast(signed);
                    const parsed = h.nft.interface.parseTransaction({ data: ethers.Transaction.from(signed).data });
                    if (parsed?.name !== "commit") return tx;
                    commits++;
                    await tx.wait();
                    hash = tx.hash;
                    throw Object.assign(new Error("response timed out after mining"), { code: "TIMEOUT" });
                };
                provider.getTransactionReceipt = async value => {
                    if (value === hash && ++lookups === 1) {
                        throw Object.assign(new Error("receipt RPC timed out once"), { code: "TIMEOUT" });
                    }
                    return receipt(value);
                };
                const job = await app.accept(operation, operation === "update" ? { id: tokenId, version: 1n } : null,
                    input("mined despite loss"), undefined, { tokenId });
                assert.equal(await job.result, "complete");
                assert.equal(lookups, 2);
                assert.equal(commits, 1);
                assert.equal((await h.nft.getRequest(job.requestId)).phase, 3n);
                assert.equal((await h.nft.getManagedState(tokenId)).version, operation === "update" ? 2n : 1n);
                assert.equal(await h.nft.totalSupply(), 1n);
                assert.equal(h.effects.unpin, 0);
            } finally { provider.getTransactionReceipt = receipt; provider.broadcastTransaction = broadcast; await h.stop(); }
        });
    }

    for (const phase of ["send", "confirm"] as const) {
        it(`observes transaction ${phase} without treating a confirmation wait as an RPC timeout`, async function () {
            const h = await harness();
            const provider = h.wallet.provider!;
            const broadcast = provider.broadcastTransaction.bind(provider);
            try {
                const app = await h.connect();
                const failure = Object.assign(new Error(`fixture ${phase} timed out`), { code: "TIMEOUT" });
                provider.broadcastTransaction = async () => {
                    if (phase === "send") throw failure;
                    return { wait: async () => { throw failure; } } as Awaited<ReturnType<typeof broadcast>>;
                };
                const job = await app.accept("create", null, input(phase));
                await assert.rejects(job.result, /timed out/);
                const fault = await h.observation();
                assert.equal(fault.step, "transaction-" + phase);
                assert.equal(fault.requestId, job.requestId);
                assert.equal(fault.outcome, "unknown");
                assert.equal(fault.classification.action, "reconcile");
                assert.match(fault.hash, /^0x[0-9a-f]{64}$/);
                if (phase === "send") assert.ok(fault.events.includes("A1"));
                else assert.ok(!fault.events.includes("A1"));
                assert.ok([...h.local.keys()].some(key => key.endsWith(":managed-send")));
            } finally { provider.broadcastTransaction = broadcast; await h.stop(); }
        });
    }

    for (const operation of ["create", "update"] as const) {
        it(`observes C1 and blocks the ${operation} commit when retention cannot be confirmed`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                const id = 205n;
                if (operation === "update") await (await app.accept("create", null, input("initial"), undefined, { tokenId: id })).result;
                const oldPins = new Set(h.pins);
                h.setKuboFault((url, _req, _res) => {
                    if (url.pathname.endsWith("/pin/ls")) {
                        for (const pin of h.pins) if (!oldPins.has(pin)) h.pins.delete(pin);
                    }
                    return false;
                });
                const job = await app.accept(operation, operation === "update" ? { id, version: 1n } : null,
                    input("incomplete retention"), undefined, { tokenId: id });
                await assert.rejects(job.result, /必要なDApps用pin/);
                const fault = await h.observation();
                assert.deepEqual(fault.events, ["C1"]);
                assert.equal(fault.step, "commit-prerequisite");
                assert.equal(fault.outcome, "not-sent");
                assert.equal(fault.classification.kind, "order");
                const item = await h.nft.getRequest(job.requestId);
                assert.equal(item.committed, false);
                assert.equal(item.phase, 4n);
                assert.equal((await h.nft.getManagedState(id)).version, operation === "update" ? 1n : 0n);
            } finally { await h.stop(); }
        });
    }

    it("observes C1 and prevents Unpin if Delete's confirmation prerequisite is missing", async function () {
        const h = await harness();
        const provider = h.wallet.provider!;
        const call = provider.call.bind(provider);
        try {
            const app = await h.connect();
            const id = 206n;
            await (await app.accept("create", null, input("before deleting"), undefined, { tokenId: id })).result;
            const selector = h.nft.interface.getFunction("getRequest")!.selector;
            provider.call = async tx => {
                const response = await call(tx);
                if (typeof tx.data !== "string" || !tx.data.startsWith(selector)) return response;
                const [item] = h.nft.interface.decodeFunctionResult("getRequest", response);
                if (item.operation !== 2n || item.phase !== 2n) return response;
                const fields = Array.from(item);
                fields[8] = false; // Inject a missing commit confirmation into the observed request snapshot.
                return h.nft.interface.encodeFunctionResult("getRequest", [fields]);
            };
            const job = await app.accept("delete", { id, version: 1n }, input("delete without confirmation"));
            await assert.rejects(job.result, /削除確定前/);
            const fault = await h.observation();
            assert.deepEqual(fault.events, ["C1"]);
            assert.equal(fault.step, "unpin-prerequisite");
            assert.equal(fault.requestId, job.requestId);
            assert.equal(h.effects.unpin, 0);
            assert.equal(fault.result, "held");
            assert.equal((await h.nft.getManagedState(id)).deleted, true);
            assert.equal(await h.nft.activeRequestByToken(id), job.requestId);
            assert.equal(h.pins.size, 2);
        } finally { provider.call = call; await h.stop(); }
    });

    it("keeps a lost pin response on hold, including when another tab starts", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.faults.lostPin = true;
            const accepted = await app.accept("create", null, input("pin response"), undefined, { tokenId: 17n });
            await assert.rejects(accepted.result, /保留/);
            assert.equal(h.effects.add, 1);
            h.newSession();
            await (await h.connect()).recoverOnStartup();
            assert.equal((await h.nft.getRequest(accepted.requestId)).phase, 1n);
            assert.equal(h.effects.unpin, 0);
            assert.equal(await h.nft.totalSupply(), 0n);
        } finally { await h.stop(); }
    });

    it("keeps a lost Unpin response and refuses repeated release on restart", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const created = await app.accept("create", null, input("to delete"), undefined, { tokenId: 5n });
            await created.result;
            h.faults.lostUnpin = true;
            await assert.rejects(app.execute("delete", { id: 5n, version: 1n }, input("ignored")));
            assert.equal(h.effects.unpin, 1);
            await assert.rejects((await h.connect()).recoverOnStartup(), /Unpinの送信結果が不明/);
            assert.equal(h.effects.unpin, 1);
            const req = await h.nft.getRequest(await h.nft.activeRequest(h.wallet.address));
            assert.notEqual(await h.nft.cidCleanupLock(req.metadataCID), ethers.ZeroHash);
        } finally { await h.stop(); }
    });

    it("rejects a stored raw transaction for a different contract before broadcasting", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const signed = await h.wallet.signTransaction({
                to: h.wallet.address, chainId: (await ethers.provider.getNetwork()).chainId, gasLimit: 21_000n,
                gasPrice: 1_000_000_000n, nonce: await h.wallet.getNonce(), value: 0n,
            });
            const scope = globalThis.sessionStorage.getItem("managed-nfts:execution-scope");
            const chain = (await ethers.provider.getNetwork()).chainId;
            h.local.set(`managed-nfts:${chain}:${h.nft.target}:${h.wallet.address}:${scope}:managed-send`,
                JSON.stringify({ signed, hash: ethers.keccak256(signed) }));
            const before = await h.wallet.getNonce();
            await assert.rejects(app.resumeManaged(), /署名者・チェーン・宛先/);
            assert.equal(await h.wallet.getNonce(), before);
        } finally { await h.stop(); }
    });

    it("keeps the execution right when HTTP 400 alone does not prove metadata pin termination", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            h.faults.rejectSecondPin = true;
            const work = await app.accept("create", null, input("partial response"), undefined, { tokenId: 7n });
            await assert.rejects(work.result, /保留/);
            assert.equal(h.effects.pin, 2);
            assert.equal(h.effects.unpin, 0);
            assert.equal((await h.nft.getRequest(work.requestId)).phase, 1n);
            assert.equal(await h.nft.activeRequestByToken(7n), work.requestId);
            assert.equal(await h.nft.totalSupply(), 0n);
        } finally { await h.stop(); }
    });

    it("observes a prepared transaction after restart and aborts it without uploading data", async function () {
        const h = await harness();
        try {
            await h.connect();
            const localKey = await h.localKey();
            const id = ethers.id("prepared on restart");
            const cid = "bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq";
            const request = await h.nft.connect(h.wallet).prepare.populateTransaction(id, 0, 19, 0, h.wallet.address, cid, cid);
            const signed = await h.wallet.signTransaction(await h.wallet.populateTransaction(request));
            await (await ethers.provider.broadcastTransaction(signed)).wait();
            h.local.set(localKey + ":managed-request", id);
            h.local.set(localKey + ":managed-send", JSON.stringify({ hash: ethers.keccak256(signed), signed, requestId: id, method: "prepare" }));
            await (await h.connect()).recoverOnStartup();
            assert.equal((await h.nft.getRequest(id)).phase, 4n);
            assert.equal(h.effects.add, 0);
            assert.equal(h.effects.unpin, 0);
            assert.equal(h.local.get(localKey + ":managed-send"), undefined);
        } finally { await h.stop(); }
    });

    for (const route of ["startup", "resume"]) {
        it(`recovers a mined commit via ${route} without replaying the mint`, async function () {
            const h = await harness();
            try {
                const app = await h.connect();
                holdCommit(h);
                const work = await app.accept("create", null, input("already issued"), undefined, { tokenId: 11n });
                await assert.rejects(work.result, /commit broadcast result unknown/);
                const localKey = await h.localKey();
                const pending = JSON.parse(h.local.get(localKey + ":managed-send")!);
                assert.equal(pending.requestId, work.requestId);
                await (await ethers.provider.broadcastTransaction(pending.signed)).wait();
                const before = await h.wallet.getNonce();
                const recovery = await h.connect();
                const notices: unknown[][] = [];
                const notify = (...notice: unknown[]) => notices.push(notice);
                if (route === "startup") await recovery.recoverOnStartup(notify);
                else await recovery.resumeManaged(false, undefined, notify);
                assert.deepEqual(notices, [[work.requestId, "create", 3n]]);
                assert.equal(await h.wallet.getNonce(), before + 1);
                assert.equal(await h.nft.getTotalSupply(), 1n);
                assert.equal((await h.nft.getRequest(work.requestId)).phase, 3n);
                assert.equal(h.effects.add, 2);
            } finally { await h.stop(); }
        });
    }

    it("reports separate terminal and held startup requests by ID", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const tokenId = 407n;
            await (await app.accept("create", null, input("delete seed"), undefined, { tokenId })).result;
            const c = h.nft.connect(h.wallet);
            const localKey = await h.localKey();
            const aborted = ethers.id("startup abort");
            const deleted = ethers.id("startup delete");
            const held = ethers.id("startup held");
            const cid = "bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq";
            await c.prepare(aborted, 0, 408n, 0, h.wallet.address, cid, cid);
            await c.prepare(deleted, 2, tokenId, 1, ethers.ZeroAddress, "", "");
            await c.commit(deleted);
            await c.prepare(held, 0, 409n, 0, h.wallet.address, cid.slice(0, -1) + "a", cid.slice(0, -1) + "a");
            await c.markUploadStarted(held, ethers.id("still in progress"));
            h.local.set(localKey + ":managed-request", held);
            h.local.set(localKey + ":upload:" + aborted, "acknowledged");
            const notices: unknown[][] = [];
            await assert.rejects(app.recoverOnStartup((...notice: unknown[]) => notices.push(notice)),
                (error: Error & { related?: { requestId?: string }[] }) => {
                    assert.match(error.message, /保留/);
                    assert.deepEqual(error.related?.map(fault => fault.requestId), [held]);
                    return true;
                });
            assert.deepEqual(notices, [[aborted, "create", 4n], [deleted, "delete", 3n]]);
            assert.equal((await c.getRequest(held)).phase, 1n);
        } finally { await h.stop(); }
    });

    it("starts the reserved Unpin after restart when nothing was sent", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            await (await app.accept("create", null, input("delete restart"), undefined, { tokenId: 13n })).result;
            const id = ethers.id("delete restart");
            const c = h.nft.connect(h.wallet);
            await c.prepare(id, 2, 13, 1, ethers.ZeroAddress, "", "");
            await c.commit(id);
            await c.reserveCleanup(id, false);
            assert.equal(h.effects.unpin, 0);
            const notices: unknown[][] = [];
            await (await h.connect()).resumeManaged(false, undefined, (...notice: unknown[]) => notices.push(notice));
            assert.deepEqual(notices, [[id, "delete", 3n]]);
            assert.equal(h.effects.unpin, 2);
            assert.equal((await c.getRequest(id)).phase, 3n);
        } finally { await h.stop(); }
    });

    it("uses another tab's acknowledged Unpin without dispatching it again", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const minted = await app.accept("create", null, input("acknowledged delete"), undefined, { tokenId: 14n });
            await minted.result;
            const populate = h.wallet.populateTransaction.bind(h.wallet);
            let stopped = false;
            h.wallet.populateTransaction = async request => {
                if (!stopped && [...h.local].some(([key, value]) => key.includes(":unpin:") && value === "acknowledged")) {
                    stopped = true;
                    throw new Error("stopped before cleanup confirmation");
                }
                return populate(request);
            };
            const work = await app.accept("delete", { id: 14n, version: 1n }, input("delete"));
            await assert.rejects(work.result, /stopped before cleanup confirmation/);
            assert.equal(h.effects.unpin, 1);
            h.newSession();
            const recovery = await h.connect(true);
            await recovery.recoverOnStartup();
            assert.equal(h.effects.unpin, 2);
            assert.equal((await h.nft.getRequest(work.requestId)).phase, 3n);
        } finally { await h.stop(); }
    });

    it("repairs a missing pin on startup and resumes confirmation without repeating the write", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            interruptBeforeTransaction(h.wallet, h.nft.interface.getFunction("confirmCommit")!.selector,
                "stopped before commit confirmation");
            const work = await app.accept("create", null, input("restore pin"), undefined, { tokenId: 16n });
            await assert.rejects(work.result, /stopped before commit confirmation/);
            h.pins.delete([...h.pins][0]);
            const populate = h.wallet.populateTransaction.bind(h.wallet);
            let stopped = false;
            h.wallet.populateTransaction = async request => {
                if (!stopped && [...h.local].some(([key, value]) => key.includes(":repair:") && value === "acknowledged")) {
                    stopped = true;
                    throw new Error("stopped before repair confirmation");
                }
                return populate(request);
            };
            await assert.rejects(app.recoverOnStartup(), /stopped before repair confirmation/);
            assert.equal(h.effects.pin, 3);
            assert.equal((await h.nft.getRequest(work.requestId)).repairPending, true);
            h.newSession();
            await (await h.connect(true)).recoverOnStartup();
            assert.equal(h.effects.pin, 3);
            assert.equal((await h.nft.getRequest(work.requestId)).phase, 3n);
        } finally { await h.stop(); }
    });

    it("queues the ordinary delete entry point against an in-flight create by token ID", async function () {
        const h = await harness();
        let release = () => {};
        try {
            const app = await h.connect();
            const populate = h.wallet.populateTransaction.bind(h.wallet);
            let entered = () => {};
            const reached = new Promise<void>(resolve => { entered = resolve; });
            const gate = new Promise<void>(resolve => { release = resolve; });
            h.wallet.populateTransaction = async request => {
                h.wallet.populateTransaction = populate;
                entered();
                await gate;
                return populate(request);
            };
            const create = await app.accept("create", null, input("dependent create"));
            await reached;
            assert.equal(app.pendingCreates()[0].tokenId, create.tokenId);
            let queued = () => {};
            const waiting = new Promise<void>(resolve => { queued = resolve; });
            const deleting = app.execute("delete", null, input("delete"), pending => { if (pending) queued(); }, create.tokenId);
            await Promise.race([waiting, deleting]);
            assert.equal(h.effects.add, 0);
            release();
            await create.result;
            assert.equal(await deleting, "complete");
            assert.equal((await h.nft.getManagedState(create.tokenId)).deleted, true);
        } finally { release(); await h.stop(); }
    });

    it("reports gateway metadata failure and retains the confirmed NFT fields", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const work = await app.accept("create", null, input("metadata"), undefined, { tokenId: 15n });
            await work.result;
            const list = await app.list();
            assert.equal(list[0].id, 15n);
            assert.equal(list[0].version, 1n);
            assert.equal(list[0].metadataUnavailable, true);
            assert.ok(![...h.local.keys()].some(key => key.includes(":history:")));
        } finally { await h.stop(); }
    });

    const pairs = [
        ["create", "create"], ["create", "update"], ["create", "delete"],
        ["update", "create"], ["update", "update"], ["update", "delete"],
        ["delete", "create"], ["delete", "update"], ["delete", "delete"],
    ] as const;

    async function settled(result: Promise<unknown>) {
        try { await result; return true; } catch { return false; }
    }

    for (const independent of [false, true]) {
        for (const [firstOp, secondOp] of pairs) {
            it(`${independent ? "independent" : "same instance"} ${firstOp} → ${secondOp} on the same NFT`, async function () {
                const h = await harness();
                let release: () => void = () => {};
                try {
                    const app = await h.connect();
                    const tokenId = 27n;
                    const selected = { id: tokenId, version: 1n };
                    if (firstOp !== "create") {
                        await (await app.accept("create", null, input("seed"), undefined, { tokenId })).result;
                    }
                    const startNonce = await h.wallet.getNonce();
                    const startWrites = h.effects.add;
                    const method = independent ? (firstOp === "delete" ? "commit" : "markUploadStarted")
                        : firstOp === "update" ? "prepareUpdate" : "prepare";
                    const gate = pauseTransaction(h, method);
                    release = gate.release;
                    const first = await app.accept(firstOp, firstOp === "create" ? null : selected, input("first"), undefined, { tokenId });
                    await Promise.race([
                        gate.reached,
                        first.result.then(() => { throw new Error("First operation completed without the test synchronization point"); }),
                    ]);
                    if (independent) {
                        assert.equal(await h.nft.activeRequestByToken(tokenId), first.requestId);
                        h.newSession();
                    }
                    const secondApp = independent ? await h.connect(true) : app;
                    const targetsPendingCreate = firstOp === "create" && secondOp !== "create";
                    const waiting: boolean[] = [];
                    const nonceBeforeSecond = await h.wallet.getNonce();
                    const writesBeforeSecond = h.effects.add;
                    let second;
                    let admissionError: unknown;
                    try {
                        second = await secondApp.accept(secondOp, secondOp === "create" || targetsPendingCreate ? null : selected,
                            input("second"), value => waiting.push(value),
                            { tokenId, targetVersion: firstOp === "update" && secondOp === "update" ? 3n : undefined });
                    } catch (error) {
                        admissionError = error;
                    }
                    const rejectedEarly = secondOp === "create" || firstOp === "delete";
                    assert.equal(Boolean(admissionError), rejectedEarly);
                    if (rejectedEarly) {
                        assert.equal(await h.wallet.getNonce(), nonceBeforeSecond);
                        assert.equal(h.effects.add, writesBeforeSecond);
                        assert.deepEqual(waiting, []);
                    }
                    if (second) {
                        assert.deepEqual(waiting, [true]);
                        assert.equal((await h.nft.getRequest(second.requestId)).phase, 0n);
                        assert.equal(await h.wallet.getNonce(), nonceBeforeSecond);
                        assert.equal(h.effects.add, writesBeforeSecond);
                    }
                    release();
                    const firstOK = await settled(first.result);
                    const secondOK = second ? await settled(second.result) : false;
                    assert.equal(firstOK, true);
                    assert.equal(secondOK, !rejectedEarly);
                    assert.deepEqual(waiting, rejectedEarly ? [] : [true, false]);
                    const finalOp = secondOK ? secondOp : firstOp;
                    const deleted = finalOp === "delete";
                    const finalVersion = BigInt(Number(firstOK && firstOp === "update") + Number(secondOK && secondOp === "update") + 1);
                    const state = await h.nft.getManagedState(tokenId);
                    assert.equal(state.deleted, deleted);
                    assert.equal(state.owner, deleted ? ethers.ZeroAddress : h.wallet.address);
                    assert.equal(state.version, finalVersion);
                    if (!deleted) assert.match(await h.nft.tokenURI(tokenId), /^ipfs:\/\/b/);
                    const successfulWrites = [firstOK && firstOp, secondOK && secondOp]
                        .filter(operation => operation === "create" || operation === "update").length;
                    assert.equal(h.effects.add - startWrites, successfulWrites * 2);
                    assert.ok(await h.wallet.getNonce() > startNonce);
                    assert.deepEqual(Array.from(await h.nft.getActiveRequests(h.wallet.address)), []);
                } finally {
                    release();
                    await h.stop();
                }
            });
        }
    }

    it("rejects a competing browser before any external write when Besu holds the NFT", async function () {
        const h = await harness();
        try {
            const id = ethers.id("prepared in another browser");
            await h.nft.connect(h.wallet).prepare(id, 0, 80n, 0n, h.wallet.address, "bafkmetadata", "bafkimage");
            h.newSession();
            const app = await h.connect(true);
            const nonce = await h.wallet.getNonce();
            await assert.rejects(app.accept("create", null, input("competitor"), undefined, { tokenId: 80n }), /作成済み、または作成処理中/);
            assert.equal(await h.wallet.getNonce(), nonce);
            assert.equal(h.effects.add, 0);
            assert.equal(await h.nft.activeRequestByToken(80n), id);
        } finally { await h.stop(); }
    });

    it("does not broadcast prepare if persisting the signed transaction fails", async function () {
        const h = await harness();
        try {
            const app = await h.connect();
            const storage = globalThis.localStorage;
            const persist = storage.setItem.bind(storage);
            storage.setItem = (key, value) => {
                if (key.endsWith(":managed-send")) throw new Error("storage unavailable");
                persist(key, value);
            };
            const nonce = await h.wallet.getNonce();
            const job = await app.accept("create", null, input("storage error"), undefined, { tokenId: 82n });
            await assert.rejects(job.result, /storage unavailable/);
            assert.equal(await h.wallet.getNonce(), nonce);
            assert.equal(await h.nft.activeRequestByToken(82n), ethers.ZeroHash);
            assert.equal(h.effects.add, 0);
        } finally { await h.stop(); }
    });

    it("does not send a new transaction while an earlier browser outbox is unresolved", async function () {
        const h = await harness();
        try {
            await h.connect();
            const address = await h.nft.getAddress();
            const nonce = await h.wallet.getNonce();
            const request = await h.nft.prepare.populateTransaction(ethers.id("previous tab"), 0, 83n, 0n,
                h.wallet.address, "bafkmetadata", "bafkimage");
            const signed = await h.wallet.signTransaction(await h.wallet.populateTransaction(request));
            h.local.set(`${await h.localKey()}:managed-send`, JSON.stringify({ signed, hash: ethers.keccak256(signed) }));
            h.newSession();
            const app = await h.connect(true);
            await assert.rejects(app.recoverOnStartup(), /別の実行記録に未確定/);
            const result = await app.accept("create", null, input("new request"), undefined, { tokenId: 84n });
            await assert.rejects(result.result, /別の実行記録に未確定/);
            assert.equal(await h.wallet.getNonce(), nonce);
            assert.equal(h.effects.add, 0);
        } finally { await h.stop(); }
    });

    for (const fault of ["none", "rejected", "unknown"] as const) {
        it(`revalidates a queued delete after an update with outcome: ${fault}`, async function () {
            const h = await harness();
            let release = () => {};
            try {
                const app = await h.connect();
                const tokenId = 81n;
                await (await app.accept("create", null, input("seed"), undefined, { tokenId })).result;
                const populate = h.wallet.populateTransaction.bind(h.wallet);
                let reached = () => {};
                const atGate = new Promise<void>(resolve => { reached = resolve; });
                const gate = new Promise<void>(resolve => { release = resolve; });
                h.wallet.populateTransaction = async request => {
                    h.wallet.populateTransaction = populate;
                    reached();
                    await gate;
                    if (fault === "rejected") throw new Error("signing failed before broadcast");
                    return populate(request);
                };
                h.faults.lostPin = fault === "unknown";
                const update = await app.accept("update", { id: tokenId, version: 1n }, input("update"));
                await Promise.race([atGate, update.result.then(() => { throw Error("Synchronization point missed"); })]);
                const before = await h.wallet.getNonce();
                const writes = h.effects.add;
                const waiting: boolean[] = [];
                const remove = await app.accept("delete", { id: tokenId, version: 1n }, input("delete"),
                    value => waiting.push(value));
                assert.deepEqual(waiting, [true]);
                assert.equal(await h.wallet.getNonce(), before);
                assert.equal(h.effects.add, writes);
                release();
                assert.equal(await settled(update.result), fault === "none");
                if (fault !== "unknown") {
                    assert.equal(await settled(remove.result), true);
                    assert.deepEqual(waiting, [true, false]);
                } else {
                    const stillWaiting = await Promise.race([
                        remove.result.then(() => false, () => false),
                        new Promise<boolean>(resolve => setTimeout(() => resolve(true), 650)),
                    ]);
                    assert.equal(stillWaiting, true);
                    assert.deepEqual(waiting, [true]);
                }
                const state = await h.nft.getManagedState(tokenId);
                assert.equal(state.deleted, fault !== "unknown");
                assert.equal(state.version, fault === "none" ? 2n : 1n);
                if (fault === "unknown") {
                    assert.equal((await h.nft.getRequest(remove.requestId)).phase, 0n);
                    const queued = [...h.local.entries()].find(([key]) => key.endsWith(":waiting"));
                    assert.ok(queued?.[1].includes(remove.requestId));
                }
            } finally {
                release();
                await h.stop();
            }
        });
    }
});
