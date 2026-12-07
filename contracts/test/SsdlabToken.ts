import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

async function deployFixture() {
    const [owner, addr1, addr2] = await ethers.getSigners();
    const ownerAddress = await owner.getAddress();
    const SsdlabToken = await ethers.deployContract("SsdlabToken", [ownerAddress]);
    return { SsdlabToken, owner, addr1, addr2 };
}

describe("SsdlabToken Contract", function () {
    it("NFT・権限管理・信用スコアの対応インターフェースを正しく返す", async function () {
        const { SsdlabToken } = await deployFixture();
        const ratingFunctions = [
            "setOperator(address)", "rate(address,int8)",
            "removeRating(address)", "ratingOf(address)",
        ];
        const ratingId = ethers.toBeHex(ratingFunctions.reduce(
            (id, signature) => id ^ BigInt(ethers.id(signature).slice(0, 10)), 0n,
        ), 4);

        for (const interfaceId of [
            "0x01ffc9a7", // ERC165
            "0x80ac58cd", // ERC721
            "0x5b5e139f", // ERC721Metadata
            "0x7965db0b", // AccessControl
            ratingId, // IERC4974
        ]) {
            expect(await SsdlabToken.supportsInterface(interfaceId), interfaceId).to.equal(true);
        }
        expect(await SsdlabToken.supportsInterface("0xffffffff")).to.equal(false);
        expect(await SsdlabToken.supportsInterface("0x12345678")).to.equal(false);
    });

    it("NFTの発行", async function () {
        const { SsdlabToken, addr1, addr2 } = await deployFixture();

        // addr1がNFTを発行
        let tokenName: any = "Test Base Token";
        const tx1 = await SsdlabToken.safeMint(addr1.address, tokenName);
        await tx1.wait();

        // NFTの発行が成功しているか確認
        expect(await SsdlabToken.balanceOf(addr1.address)).to.equal(1);
        expect(await SsdlabToken.getTokenName(0)).to.equal(tokenName);
        
        // addr2がNFTを発行(with IPFS)
        tokenName = "Test IPFS Token";
        const tokenURI = "http://localhost:5001/api/v0/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
        const tokenID= await SsdlabToken.safeMintIPFS(addr2.address, tokenName, tokenURI);
    
        // NFTの発行が成功しているか確認
        expect(await SsdlabToken.balanceOf(addr2.address)).to.equal(1);
        expect(await SsdlabToken.getTokenName(1)).to.equal(tokenName);
        expect(await SsdlabToken.getTokenURI(1)).to.equal(tokenURI);
    });

    it("NFTの発行と転送", async function () {
        const { SsdlabToken, addr1, addr2 } = await deployFixture();
        const tokenName = "Test Transfer Token";

        // addr1がNFTを発行
        await SsdlabToken.connect(addr1).safeMint(addr1.address, tokenName);

        // NFTの発行が成功しているか確認
        expect(await SsdlabToken.balanceOf(addr1.address)).to.equal(1);
        expect(await SsdlabToken.getTokenName(0)).to.equal(tokenName);

        // addr1がaddr2にNFTを送る
        await SsdlabToken.connect(addr1).transferFrom(addr1.address, addr2.address, 0);

        // addr2がNFTを受け取ったか確認
        expect(await SsdlabToken.balanceOf(addr2.address)).to.equal(1);
        expect(await SsdlabToken.balanceOf(addr1.address)).to.equal(0);
        expect(await SsdlabToken.ownerOf(0)).to.equal(addr2.address);
    });
});
