import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

describe("Middleware", function () {
    it("keeps CID and version history, rejects stale writes, and emits the current CID on deletion", async function () {
        const [owner, other] = await ethers.getSigners();
        const nft = await ethers.deployContract("Middleware", ["Managed NFT", "MNFT"]);
        const tokenId = 10n;
        const first = "ipfs://bafkfirst";
        const second = "ipfs://bafksecond";
        const image = "ipfs://bafkimage";

        await expect(nft.safeMint(tokenId, owner.address, "https://gateway/ipfs/bafkfirst", image))
            .to.be.revertedWithCustomError(nft, "InvalidIPFSURI");
        await nft.safeMint(tokenId, owner.address, first, image);
        expect(await nft.tokenOfOwnerByIndex(owner.address, 0)).to.equal(tokenId);
        expect(await nft.getCurrentMetadataVersion(tokenId)).to.equal(1n);
        expect(await nft.getLatestCID(tokenId)).to.equal("bafkfirst");

        await expect(nft.connect(other).updateTokenURI(tokenId, second, image, 2))
            .to.be.revertedWith("Middleware: caller is not the owner");
        await expect(nft.updateTokenURI(tokenId, second, image, 3))
            .to.be.revertedWithCustomError(nft, "InvalidMetadataVersion");
        await expect(nft.updateTokenURI(tokenId, second, image, 2)).to.emit(nft, "MetadataUpdated");
        await expect(nft.updateTokenURI(tokenId, first, image, 2))
            .to.be.revertedWithCustomError(nft, "InvalidMetadataVersion");
        expect(await nft.tokenURI(tokenId)).to.equal(second);
        expect(await nft.getPrevCID(tokenId)).to.equal("bafkfirst");
        const history = await nft.getMetadataHistory(tokenId);
        expect(history.versions).to.deep.equal([1n, 2n]);

        await expect(nft.connect(other).deleteNFT(tokenId, 2))
            .to.be.revertedWith("BurnableNFT: caller is not the owner");
        await expect(nft.deleteNFT(tokenId, 2))
            .to.emit(nft, "IPFSUnpinRequested")
            .withArgs(tokenId, "bafksecond", owner.address)
            .and.to.emit(nft, "NFTBurned")
            .withArgs(tokenId, owner.address, second);
        expect(await nft.balanceOf(owner.address)).to.equal(0n);
        expect(await nft.getDeleted(tokenId)).to.equal(true);
        await expect(nft.safeMint(tokenId, owner.address, first, image))
            .to.be.revertedWithCustomError(nft, "TokenPreviouslyDeleted");
    });

    it("rejects stale updates and deletes from independent connections to the same owner", async function () {
        const [owner] = await ethers.getSigners();
        const nft = await ethers.deployContract("Middleware", ["Managed NFT", "MNFT"]);
        const deviceA = nft.connect(owner);
        const deviceB = await ethers.getContractAt("Middleware", await nft.getAddress(), owner);
        const image = "ipfs://bafkimage";
        await deviceA.safeMint(1n, owner.address, "ipfs://bafkfirst", image);
        const firstView: bigint = await deviceA.getCurrentMetadataVersion(1n);
        const secondView: bigint = await deviceB.getCurrentMetadataVersion(1n);
        await deviceA.updateTokenURI(1n, "ipfs://bafksecond", image, firstView + 1n);
        await expect(deviceB.deleteNFT(1n, secondView))
            .to.be.revertedWithCustomError(nft, "StaleDeleteVersion").withArgs(1n, 2n, 1n);
        await expect(deviceB.updateTokenURI(1n, "ipfs://bafkthird", image, secondView + 1n))
            .to.be.revertedWithCustomError(nft, "InvalidMetadataVersion");
        await deviceB.deleteNFT(1n, 2n);
        await expect(deviceA.updateTokenURI(1n, "ipfs://bafkthird", image, 3n))
            .to.be.revertedWithCustomError(nft, "ERC721NonexistentToken").withArgs(1n);
    });

    it("counts shared CIDs, retention across updates and reuse after deletion", async function () {
        const [owner, other] = await ethers.getSigners();
        const nft = await ethers.deployContract("Middleware", ["Managed NFT", "MNFT"]);
        const uri = "ipfs://bafkshared";
        const image = "ipfs://bafkimage";
        await nft.safeMint(1n, owner.address, uri, image);
        await nft.connect(other).safeMint(2n, other.address, uri, image);
        for (const cid of ["bafkshared", "bafkimage"]) {
            expect(await nft.getCIDReferences(cid)).to.deep.equal([2n, 0n]);
        }
        await expect(nft.deleteNFT(1n, 1n)).to.emit(nft, "IPFSUnpinRequested")
            .withArgs(1n, "bafkimage", owner.address);
        expect(await nft.getCIDReferences("bafkshared")).to.deep.equal([1n, 0n]);
        await nft.connect(other).deleteNFT(2n, 1n);
        expect(await nft.getCIDReferences("bafkshared")).to.deep.equal([0n, 0n]);
        await nft.safeMint(3n, owner.address, uri, image);
        expect(await nft.getCIDReferences("bafkshared")).to.deep.equal([1n, 0n]);
        await nft.batchUpdateTokenURIs([3n], ["ipfs://bafknew"], [image], [2n]);
        expect(await nft.getCIDReferences("bafkshared")).to.deep.equal([0n, 1n]);
        expect(await nft.getCIDReferences("bafkimage")).to.deep.equal([1n, 1n]);
        await nft.deleteNFT(3n, 2n);
        expect(await nft.getCIDReferences("bafkimage")).to.deep.equal([0n, 1n]);
    });

    it("rolls back an earlier update when a later batch item has a stale version", async function () {
        const [owner] = await ethers.getSigners();
        const nft = await ethers.deployContract("Middleware", ["Managed NFT", "MNFT"]);
        const original = "ipfs://bafkfirst";
        const image = "ipfs://bafkimage";
        await nft.safeMint(1n, owner.address, original, image);
        await nft.safeMint(2n, owner.address, "ipfs://bafksecond", image);

        await expect(nft.batchUpdateTokenURIs([1n, 2n], ["ipfs://bafknew", "ipfs://bafkstale"], [image, image], [2n, 1n]))
            .to.be.revertedWithCustomError(nft, "InvalidMetadataVersion");
        expect(await nft.tokenURI(1n)).to.equal(original);
        expect(await nft.getCurrentMetadataVersion(1n)).to.equal(1n);
    });
});
