import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.connect();
const { loadFixture } = networkHelpers;

describe("DatabaseTransaction", function () {
    async function deployFixture() {
        const [owner, user1, user2] = await ethers.getSigners();
        const contract = await ethers.deployContract("DatabaseTransaction", ["Database NFT", "DNFT"]);
        return { contract, owner, user1, user2 };
    }

    it("create: NFTを発行できる", async function () {
        const { contract, user1 } = await loadFixture(deployFixture);
        const tokenURI = "ipfs://QmExampleCreate";

        await contract.connect(user1).safeMint(user1.address, tokenURI);
        const tokenId = (await contract.getTotalSupply()) - 1n;

        expect(await contract.ownerOf(tokenId)).to.equal(user1.address);
        expect(await contract.tokenURI(tokenId)).to.equal(tokenURI);
        expect(await contract.getCurrentMetadataVersion(tokenId)).to.equal(1n);
        expect(await contract.getLatestCID(tokenId)).to.equal("QmExampleCreate");
        expect(await contract.getPrevCID(tokenId)).to.equal("");
        expect(await contract.getDeleted(tokenId)).to.equal(false);
    });

    it("update: バージョン指定で更新できる", async function () {
        const { contract, user1 } = await loadFixture(deployFixture);
        const tokenURI1 = "ipfs://QmExampleUpdate1";
        await contract.connect(user1).safeMint(user1.address, tokenURI1);
        const tokenId = (await contract.getTotalSupply()) - 1n;

        const tokenURI2 = "ipfs://QmExampleUpdate2";
        await contract.connect(user1).updateTokenURI(tokenId, tokenURI2, 2);

        expect(await contract.tokenURI(tokenId)).to.equal(tokenURI2);
        expect(await contract.getCurrentMetadataVersion(tokenId)).to.equal(2n);
        expect(await contract.getLatestCID(tokenId)).to.equal("QmExampleUpdate2");
        expect(await contract.getPrevCID(tokenId)).to.equal("QmExampleUpdate1");
        expect(await contract.getDeleted(tokenId)).to.equal(false);
    });

    it("delete: 削除とIPFS削除要求イベントが発行される", async function () {
        const { contract, user1 } = await loadFixture(deployFixture);
        const tokenURI = "ipfs://QmExampleDelete";
        await contract.connect(user1).safeMint(user1.address, tokenURI);
        const tokenId = (await contract.getTotalSupply()) - 1n;

        await expect(contract.connect(user1).deleteNFT(tokenId))
            .to.emit(contract, "NFTBurned")
            .withArgs(tokenId, user1.address, tokenURI)
            .and.to.emit(contract, "IPFSUnpinRequested")
            .withArgs(tokenId, "QmExampleDelete", user1.address);

        expect(await contract.balanceOf(user1.address)).to.equal(0);
    });
});
