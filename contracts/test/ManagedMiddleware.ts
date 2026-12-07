import assert from "node:assert/strict";
import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();
const createNFT = 0;
const updateNFT = 1;
const deleteNFT = 2;
const metadata = "bafkmetadata";
const image = "bafkimage";
const scope = ethers.id("test-kubo");

async function fixture() {
    const [owner, other] = await ethers.getSigners();
    const nft = await ethers.deployContract("ManagedMiddleware", ["Managed", "MNFT", scope]);
    return { nft, owner, other };
}

describe("ManagedMiddleware", function () {
    it("rejects an unsent cleanup confirmation that arrives after another client marked the Unpin sent", async function () {
        const { nft, owner, other } = await fixture();
        const request = ethers.id("unsent confirmation");
        await nft.prepare(request, createNFT, 1n, 0n, owner.address, metadata, image);
        await nft.abortUnstarted(request);
        await nft.reserveCleanup(request, false);
        await nft.markCleanupSent(request, false, ethers.id("attempt"));
        await expect(nft.confirmCleanupUnsent(request, false)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await expect(nft.connect(other).confirmCleanup(request, false)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        expect(await nft.cidCleanupLock(metadata)).to.equal(request);
    });

    it("rejects an unstarted abort whose upload started in another client first", async function () {
        const { nft, owner } = await fixture();
        const request = ethers.id("late cancellation");
        await nft.prepare(request, createNFT, 2n, 0n, owner.address, metadata, image);
        await nft.markUploadStarted(request, ethers.id("attempt"));
        await expect(nft.abortUnstarted(request)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        expect(await nft.pendingCIDReferences(metadata)).to.equal(1n);
    });

    it("rejects a former owner at commit and rejects other actors modifying the request", async function () {
        const { nft, owner, other } = await fixture();
        const create = ethers.id("owner setup");
        await nft.prepare(create, createNFT, 1n, 0n, owner.address, metadata, image);
        await nft.markUploadStarted(create, ethers.id("attempt"));
        await nft.commit(create);
        await nft.confirmCommit(create);
        const update = ethers.id("owner update");
        await nft.prepare(update, updateNFT, 1n, 1n, ethers.ZeroAddress, "bafknew", image);
        await expect(nft.connect(other).markUploadStarted(update, ethers.id("attempt"))).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await expect(nft.connect(other).abortUnstarted(update)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await nft.markUploadStarted(update, ethers.id("attempt"));
        await nft.transferFrom(owner.address, other.address, 1n);
        await expect(nft.commit(update)).to.be.revertedWith("Middleware: caller is not the owner");
        await expect(nft.connect(other).commit(update)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        expect(await nft.getCurrentMetadataVersion(1n)).to.equal(1n);
    });

    it("does not double-count or release a CID used for both metadata and image", async function () {
        const { nft, owner } = await fixture();
        const request = ethers.id("same cid");
        await nft.prepare(request, createNFT, 1n, 0n, owner.address, metadata, metadata);
        expect(await nft.pendingCIDReferences(metadata)).to.equal(1n);
        await nft.markUploadStarted(request, ethers.id("attempt"));
        await nft.commit(request);
        await nft.confirmCommit(request);
        expect(await nft.getCIDReferences(metadata)).to.deep.equal([1n, 0n]);
        const deletion = ethers.id("same cid delete");
        await nft.prepare(deletion, deleteNFT, 1n, 1n, ethers.ZeroAddress, "", "");
        await nft.commit(deletion);
        await expect(nft.reserveCleanup(deletion, true)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await nft.reserveCleanup(deletion, false);
        await nft.confirmCleanupUnsent(deletion, false);
        expect((await nft.getRequest(deletion)).phase).to.equal(3n);
        expect(await nft.getCIDReferences(metadata)).to.deep.equal([0n, 0n]);
    });
    it("grants one execution right per NFT and keeps it until verification", async function () {
        const { nft, owner, other } = await fixture();
        const id = ethers.id("create");
        const conflict = ethers.id("conflict");
        await nft.prepare(id, createNFT, 1n, 0n, owner.address, metadata, image);
        expect(await nft.activeRequestByToken(1n)).to.equal(id);
        expect((await nft.getRequest(id)).epoch).to.equal(1n);
        await expect(nft.connect(other).prepare(conflict, createNFT, 1n, 0n, other.address, metadata, image))
            .to.be.revertedWithCustomError(nft, "Busy");
        expect(await nft.pendingCIDReferences(metadata)).to.equal(1n);
        await expect(nft.safeMint(1n, owner.address, "ipfs://" + metadata, "ipfs://" + image))
            .to.be.revertedWithCustomError(nft, "UseManagedRequest");
        await expect(nft.commit(id)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await nft.markUploadStarted(id, ethers.id("attempt"));
        await nft.commit(id);
        expect(await nft.activeRequestByToken(1n)).to.equal(id);
        await nft.markRepairStarted(id, ethers.id("attempt"));
        await expect(nft.confirmCommit(id)).to.be.revertedWithCustomError(nft, "Busy");
        await expect(nft.connect(other).confirmRepair(id, ethers.id("attempt"))).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await expect(nft.confirmRepair(id, ethers.id("stale attempt"))).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await nft.confirmRepair(id, ethers.id("attempt"));
        await nft.confirmCommit(id);
        expect(await nft.ownerOf(1n)).to.equal(owner.address);
        expect(await nft.activeRequestByToken(1n)).to.equal(ethers.ZeroHash);
        expect(await nft.pendingCIDReferences(metadata)).to.equal(0n);
        await expect(nft.prepare(id, createNFT, 4n, 0n, owner.address, metadata, image))
            .to.be.revertedWithCustomError(nft, "InvalidRequest");
        await expect(nft.commit(id)).to.be.revertedWithCustomError(nft, "InvalidRequest");
    });

    it("protects current references, in-flight references and registration during Unpin", async function () {
        const { nft, owner, other } = await fixture();
        const first = ethers.id("first");
        await nft.prepare(first, createNFT, 1n, 0n, owner.address, metadata, image);
        await nft.markUploadStarted(first, ethers.id("attempt"));
        await nft.commit(first);
        await nft.confirmCommit(first);

        const second = ethers.id("second");
        await nft.connect(other).prepare(second, createNFT, 2n, 0n, other.address, metadata, image);
        const deletion = ethers.id("delete");
        await nft.prepare(deletion, deleteNFT, 1n, 1n, ethers.ZeroAddress, "", "");
        await expect(nft.commit(deletion)).to.emit(nft, "IPFSUnpinRequested").withArgs(1n, metadata, owner.address);
        await expect(nft.reserveCleanup(deletion, false)).to.be.revertedWithCustomError(nft, "Busy");

        await nft.connect(other).markUploadStarted(second, ethers.id("attempt"));
        await nft.connect(other).commit(second);
        await nft.connect(other).confirmCommit(second);
        await nft.reserveCleanup(deletion, false);
        await nft.reserveCleanup(deletion, true);
        expect((await nft.getRequest(deletion)).phase).to.equal(3n);
        expect(await nft.cidCleanupLock(metadata)).to.equal(ethers.ZeroHash);

        const last = ethers.id("last owner");
        await nft.connect(other).prepare(last, deleteNFT, 2n, 1n, ethers.ZeroAddress, "", "");
        await nft.connect(other).commit(last);
        await nft.connect(other).reserveCleanup(last, false);
        await nft.connect(other).markCleanupSent(last, false, ethers.id("attempt"));
        expect((await nft.getRequest(last)).metadataCleanup).to.equal(2n);
        await expect(nft.prepare(ethers.id("reuse"), createNFT, 3n, 0n, owner.address, metadata, image))
            .to.be.revertedWithCustomError(nft, "Busy");
        await nft.connect(other).confirmCleanup(last, false);
        await nft.connect(other).reserveCleanup(last, true);
        await nft.connect(other).confirmCleanupUnsent(last, true);
        await nft.prepare(ethers.id("reuse"), createNFT, 3n, 0n, owner.address, metadata, image);
    });

    it("records failed updates until both CIDs are settled and preserves history", async function () {
        const { nft, owner } = await fixture();
        const first = ethers.id("first");
        await nft.prepare(first, createNFT, 1n, 0n, owner.address, metadata, image);
        await nft.markUploadStarted(first, ethers.id("attempt"));
        await nft.commit(first);
        await nft.confirmCommit(first);
        const next = ethers.id("next");
        await nft.prepare(next, updateNFT, 1n, 1n, ethers.ZeroAddress, "bafknew", "bafknewimage");
        await nft.markUploadStarted(next, ethers.id("attempt"));
        await nft.abort(next);
        expect((await nft.getRequest(next)).phase).to.equal(2n);
        await nft.reserveCleanup(next, false);
        await nft.confirmCleanupUnsent(next, false);
        expect(await nft.activeRequest(owner.address)).to.equal(next);
        await nft.reserveCleanup(next, true);
        await nft.confirmCleanupUnsent(next, true);
        expect((await nft.getRequest(next)).phase).to.equal(4n);
        expect(await nft.getCurrentMetadataVersion(1n)).to.equal(1n);

        const final = ethers.id("final");
        await nft.prepare(final, updateNFT, 1n, 1n, ethers.ZeroAddress, "bafknew", "bafknewimage");
        await nft.markUploadStarted(final, ethers.id("attempt"));
        await nft.commit(final);
        await nft.confirmCommit(final);
        expect(await nft.getCIDReferences(metadata)).to.deep.equal([0n, 1n]);
    });

    it("binds the target version and compares it with the actual version rather than the supplied base", async function () {
        const [owner] = await ethers.getSigners();
        const contract = await ethers.deployContract("ManagedMiddleware", ["Managed", "M", ethers.id("single Kubo")]);
        const create = ethers.id("seed for specified version");
        await contract.prepare(create, 0, 99n, 0n, owner.address, "bafkmetadata", "bafkimage");
        await contract.markUploadStarted(create, ethers.id("upload seed"));
        await contract.commit(create);
        await contract.confirmCommit(create);

        const update = ethers.id("specified version");
        await assert.rejects(contract.prepareUpdate(update, 99n, 1n, 1n, "bafknew", "bafkimage"));
        await contract.prepareUpdate(update, 99n, 1n, 4n, "bafknew", "bafkimage");
        await contract.markUploadStarted(update, ethers.id("upload higher version"));
        await contract.commit(update);
        await contract.confirmCommit(update);
        assert.equal((await contract.getManagedState(99n)).version, 4n);
        await assert.rejects(contract.prepareUpdate(ethers.id("rollback"), 99n, 4n, 3n, "bafknew", "bafkimage"));
        await assert.rejects(contract.prepareUpdate(ethers.id("late lower target"), 99n, 1n, 2n, "bafknew", "bafkimage"));
        const next = ethers.id("valid target with older base");
        await contract.prepareUpdate(next, 99n, 1n, 5n, "bafknewer", "bafkimage");
        assert.equal((await contract.getRequest(next)).version, 4n);
        await contract.markUploadStarted(next, ethers.id("upload next version"));
        await contract.commit(next);
        assert.equal((await contract.getManagedState(99n)).version, 5n);
    });

    it("rejects commit if the current version has reached the prepared target", async function () {
        const [owner] = await ethers.getSigners();
        const contract = await ethers.deployContract("ManagedMiddleware", ["Managed", "M", ethers.id("single Kubo")]);
        const tokenId = 99n;
        const create = ethers.id("seed for commit version check");
        await contract.prepare(create, 0, tokenId, 0n, owner.address, "bafkmetadata", "bafkimage");
        await contract.markUploadStarted(create, ethers.id("seed upload"));
        await contract.commit(create);
        await contract.confirmCommit(create);

        const higher = ethers.id("independent earlier commit");
        await contract.prepareUpdate(higher, tokenId, 1n, 3n, "bafkthird", "bafkimage");
        await contract.markUploadStarted(higher, ethers.id("earlier upload"));
        await contract.commit(higher);
        await contract.confirmCommit(higher);

        // Find the version mapping slot in the local chain. Then simulate the version advancing
        // after prepare to exercise the commit guard independently of the NFT lock.
        const slots = Array.from({ length: 40 }, (_, slot) =>
            ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint256", "uint256"], [tokenId, slot])));
        const values = await Promise.all(slots.map(slot => ethers.provider.getStorage(contract.target, slot)));
        const candidates = slots.filter((_, index) => BigInt(values[index]) === 3n);
        assert.equal(candidates.length, 1);
        const request = ethers.id("commit guard");
        await contract.prepareUpdate(request, tokenId, 1n, 4n, "bafkfourth", "bafkimage");
        await contract.markUploadStarted(request, ethers.id("prepared upload"));
        const cid = await contract.getLatestCID(tokenId);
        await ethers.provider.send("hardhat_setStorageAt", [contract.target, candidates[0], ethers.toBeHex(4n, 32)]);
        assert.equal((await contract.getManagedState(tokenId)).version, 4n);
        await expect(contract.commit(request)).to.be.revertedWithCustomError(contract, "InvalidRequest");
        assert.equal((await contract.getManagedState(tokenId)).version, 4n);
        assert.equal(await contract.getLatestCID(tokenId), cid);
        assert.equal((await contract.getRequest(request)).phase, 1n);
    });

    it("fences stale operations across successive requests on the same NFT", async function () {
        const { nft, owner } = await fixture();
        const initial = ethers.id("initial");
        await nft.prepare(initial, createNFT, 1n, 0n, owner.address, metadata, image);
        await nft.markUploadStarted(initial, ethers.id("attempt"));
        await nft.commit(initial);
        await nft.confirmCommit(initial);
        const first = ethers.id("first update");
        const second = ethers.id("second update");
        await nft.prepare(first, updateNFT, 1n, 1n, ethers.ZeroAddress, "bafkfirst", image);
        await expect(nft.prepare(second, updateNFT, 1n, 1n, ethers.ZeroAddress, "bafksecond", image))
            .to.be.revertedWithCustomError(nft, "Busy");
        await nft.abortUnstarted(first);
        await nft.reserveCleanup(first, false);
        await nft.confirmCleanupUnsent(first, false);
        await nft.reserveCleanup(first, true);
        await nft.prepare(second, updateNFT, 1n, 1n, ethers.ZeroAddress, "bafksecond", image);
        expect((await nft.getRequest(second)).epoch).to.equal(3n);
        await expect(nft.abort(first)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await expect(nft.commit(first)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        await expect(nft.confirmCleanup(first, false)).to.be.revertedWithCustomError(nft, "InvalidRequest");
        expect(await nft.activeRequestByToken(1n)).to.equal(second);
        await nft.markUploadStarted(second, ethers.id("attempt"));
        await nft.commit(second);
        await nft.confirmCommit(second);
        expect(await nft.getLatestCID(1n)).to.equal("bafksecond");
    });
});
