// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Utils} from "@openzeppelin/contracts/token/ERC721/utils/ERC721Utils.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";

/// @notice ERC721 for IPFS-managed NFTs with versioned metadata.
contract Middleware is ERC721Enumerable, ERC721URIStorage {
	uint256 private _tokenIdCounter;

	bytes4 private constant ERC4906_INTERFACE_ID = bytes4(0x49064906);

	struct MetadataHistory {
		string uri;
		uint256 timestamp;
		address updatedBy;
		uint256 version;
	}

	mapping(uint256 => MetadataHistory[]) private _metadataHistories;
	mapping(uint256 => uint256) private _currentMetadataVersion;
	mapping(uint256 => string) private _latestCID;
	mapping(uint256 => string) private _prevCID;
	mapping(uint256 => string) internal _latestImageCID;
	mapping(string => uint256) private _activeCIDReferences;
	mapping(string => uint256) private _retainedCIDReferences;
	mapping(uint256 => bool) private _isDeleted;

	error InvalidIPFSURI();
	error TokenPreviouslyDeleted(uint256 tokenId);
	error StaleDeleteVersion(uint256 tokenId, uint256 currentVersion, uint256 expectedVersion);
	error InvalidMetadataVersion(uint256 tokenId, uint256 currentVersion, uint256 providedVersion);

	event MetadataUpdated(
		uint256 indexed tokenId,
		string oldURI,
		string newURI,
		address indexed updatedBy,
		uint256 timestamp,
		uint256 version
	);

	event NFTBurned(uint256 indexed tokenId, address indexed burner, string uri);
	event IPFSUnpinRequested(uint256 indexed tokenId, string cid, address indexed requester);

	constructor(string memory name_, string memory symbol_) ERC721(name_, symbol_) {}

	function safeMint(uint256 tokenId, address to, string memory tokenURI_, string memory imageURI) public virtual returns (uint256) {
		if (_isDeleted[tokenId]) revert TokenPreviouslyDeleted(tokenId);
		string memory cid = _validatedCID(tokenURI_);
		string memory imageCID = _validatedCID(imageURI);
		_mint(to, tokenId);
		_setTokenURI(tokenId, tokenURI_);
		_tokenIdCounter += 1;

		_currentMetadataVersion[tokenId] = 1;
		_metadataHistories[tokenId].push(
			MetadataHistory({uri: tokenURI_, timestamp: block.timestamp, updatedBy: _msgSender(), version: 1})
		);

		_prevCID[tokenId] = "";
		_latestCID[tokenId] = cid;
		_latestImageCID[tokenId] = imageCID;
		_addActiveReferences(cid, imageCID);
		ERC721Utils.checkOnERC721Received(_msgSender(), address(0), to, tokenId, "");

		return tokenId;
	}

	function updateTokenURI(uint256 tokenId, string memory newURI, string memory imageURI, uint256 newVersion) public virtual {
		require(ownerOf(tokenId) == _msgSender(), "Middleware: caller is not the owner");

		uint256 currentVersion = _currentMetadataVersion[tokenId];
		if (newVersion != currentVersion + 1) {
			revert InvalidMetadataVersion(tokenId, currentVersion, newVersion);
		}

		_updateTokenURIInternal(tokenId, newURI, imageURI, newVersion);
	}

	function batchUpdateTokenURIs(
		uint256[] memory tokenIds,
		string[] memory newURIs,
		string[] memory imageURIs,
		uint256[] memory newVersions
	) public virtual {
		require(tokenIds.length == newURIs.length, "ERC5185: arrays length mismatch");
		require(tokenIds.length == imageURIs.length, "Middleware: image URI array length mismatch");
		require(tokenIds.length == newVersions.length, "ERC5185: version array length mismatch");
		require(tokenIds.length > 0, "ERC5185: empty arrays");

		uint256 fromTokenId = type(uint256).max;
		uint256 toTokenId = 0;

		for (uint256 i = 0; i < tokenIds.length; i++) {
			require(ownerOf(tokenIds[i]) == _msgSender(), "Middleware: caller is not the owner");

			uint256 currentVersion = _currentMetadataVersion[tokenIds[i]];
			if (newVersions[i] != currentVersion + 1) {
				revert InvalidMetadataVersion(tokenIds[i], currentVersion, newVersions[i]);
			}

			_updateTokenURIInternal(tokenIds[i], newURIs[i], imageURIs[i], newVersions[i]);

			if (tokenIds[i] < fromTokenId) fromTokenId = tokenIds[i];
			if (tokenIds[i] > toTokenId) toTokenId = tokenIds[i];
		}

		emit BatchMetadataUpdate(fromTokenId, toTokenId);
	}

	function emitBatchMetadataUpdate(uint256 fromTokenId, uint256 toTokenId) public {
		require(fromTokenId <= toTokenId, "ERC5185: invalid range");
		emit BatchMetadataUpdate(fromTokenId, toTokenId);
	}

	function deleteNFT(uint256 tokenId, uint256 expectedVersion) public virtual {
		require(_exists(tokenId), "BurnableNFT: token does not exist");
		require(ownerOf(tokenId) == _msgSender(), "BurnableNFT: caller is not the owner");

		uint256 currentVersion = _currentMetadataVersion[tokenId];
		if (expectedVersion != currentVersion) revert StaleDeleteVersion(tokenId, currentVersion, expectedVersion);

		string memory uri = tokenURI(tokenId);
		string memory cid = _latestCID[tokenId];
		string memory imageCID = _latestImageCID[tokenId];

		_removeActiveReferences(cid, imageCID);
		_isDeleted[tokenId] = true;
		_burn(tokenId);
		emit NFTBurned(tokenId, _msgSender(), uri);
		emit IPFSUnpinRequested(tokenId, cid, _msgSender());
		if (!_sameCID(cid, imageCID)) emit IPFSUnpinRequested(tokenId, imageCID, _msgSender());
	}

	/// @notice Counts references declared to this contract. Historical versions retain their references.
	function getCIDReferences(string memory cid) public view returns (uint256 active, uint256 retained) {
		return (_activeCIDReferences[cid], _retainedCIDReferences[cid]);
	}

	function getManagedState(uint256 tokenId) external view returns (address owner, uint256 version, bool deleted) {
		return (_ownerOf(tokenId), _currentMetadataVersion[tokenId], _isDeleted[tokenId]);
	}

	function getCurrentMetadataVersion(uint256 tokenId) public view returns (uint256) {
		require(_exists(tokenId), "ERC5185: query for nonexistent token");
		return _currentMetadataVersion[tokenId];
	}

	function getMetadataHistory(uint256 tokenId)
		public
		view
		returns (string[] memory uris, uint256[] memory timestamps, address[] memory updaters, uint256[] memory versions)
	{
		require(_exists(tokenId), "ERC5185: query for nonexistent token");

		MetadataHistory[] storage histories = _metadataHistories[tokenId];
		uint256 length = histories.length;

		uris = new string[](length);
		timestamps = new uint256[](length);
		updaters = new address[](length);
		versions = new uint256[](length);

		for (uint256 i = 0; i < length; i++) {
			uris[i] = histories[i].uri;
			timestamps[i] = histories[i].timestamp;
			updaters[i] = histories[i].updatedBy;
			versions[i] = histories[i].version;
		}

		return (uris, timestamps, updaters, versions);
	}

	function getMetadataUpdateCount(uint256 tokenId) public view returns (uint256) {
		require(_exists(tokenId), "ERC5185: query for nonexistent token");
		return _metadataHistories[tokenId].length;
	}

	function getLatestCID(uint256 tokenId) public view returns (string memory) {
		require(_exists(tokenId), "ERC5185: query for nonexistent token");
		return _latestCID[tokenId];
	}

	function getPrevCID(uint256 tokenId) public view returns (string memory) {
		require(_exists(tokenId), "ERC5185: query for nonexistent token");
		return _prevCID[tokenId];
	}

	function getDeleted(uint256 tokenId) public view returns (bool) {
		return _isDeleted[tokenId];
	}

	function getTotalSupply() public view returns (uint256) {
		return _tokenIdCounter;
	}

	function getBalance(address owner) public view returns (uint256) {
		return balanceOf(owner);
	}

	// ============ Overrides ============

	function tokenURI(uint256 tokenId) public view override(ERC721, ERC721URIStorage) returns (string memory) {
		return super.tokenURI(tokenId);
	}

	function _update(address to, uint256 tokenId, address auth)
		internal
		override(ERC721, ERC721Enumerable)
		returns (address)
	{
		return super._update(to, tokenId, auth);
	}

	function _increaseBalance(address account, uint128 value) internal override(ERC721, ERC721Enumerable) {
		super._increaseBalance(account, value);
	}

	function supportsInterface(bytes4 interfaceId)
		public
		view
		override(ERC721Enumerable, ERC721URIStorage)
		returns (bool)
	{
		return interfaceId == ERC4906_INTERFACE_ID || super.supportsInterface(interfaceId);
	}

	// ============ Internals ============

	function _updateTokenURIInternal(uint256 tokenId, string memory newURI, string memory imageURI, uint256 newVersion) internal {
		string memory cid = _validatedCID(newURI);
		string memory imageCID = _validatedCID(imageURI);
		string memory oldURI = tokenURI(tokenId);
		_setTokenURI(tokenId, newURI);

		_currentMetadataVersion[tokenId] = newVersion;
		_metadataHistories[tokenId].push(
			MetadataHistory({uri: newURI, timestamp: block.timestamp, updatedBy: _msgSender(), version: newVersion})
		);

		string memory previousCID = _latestCID[tokenId];
		string memory previousImageCID = _latestImageCID[tokenId];
		_removeActiveReferences(previousCID, previousImageCID);
		++_retainedCIDReferences[previousCID];
		if (!_sameCID(previousCID, previousImageCID)) ++_retainedCIDReferences[previousImageCID];
		_addActiveReferences(cid, imageCID);

		_prevCID[tokenId] = previousCID;
		_latestCID[tokenId] = cid;
		_latestImageCID[tokenId] = imageCID;

		emit MetadataUpdated(tokenId, oldURI, newURI, _msgSender(), block.timestamp, newVersion);
	}

	function _sameCID(string memory first, string memory second) private pure returns (bool) {
		return keccak256(bytes(first)) == keccak256(bytes(second));
	}

	function _addActiveReferences(string memory cid, string memory imageCID) private {
		++_activeCIDReferences[cid];
		if (!_sameCID(cid, imageCID)) ++_activeCIDReferences[imageCID];
	}

	function _removeActiveReferences(string memory cid, string memory imageCID) private {
		--_activeCIDReferences[cid];
		if (!_sameCID(cid, imageCID)) --_activeCIDReferences[imageCID];
	}

	function _validatedCID(string memory uri) internal pure returns (string memory) {
		bytes memory value = bytes(uri);
		bytes memory prefix = bytes("ipfs://");
		if (value.length <= prefix.length) revert InvalidIPFSURI();
		for (uint256 i = 0; i < prefix.length; i++) {
			if (value[i] != prefix[i]) revert InvalidIPFSURI();
		}
		bytes memory cid = new bytes(value.length - prefix.length);
		for (uint256 i = 0; i < cid.length; i++) {
			bytes1 ch = value[i + prefix.length];
			if (!((ch >= 0x30 && ch <= 0x39) || (ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a))) {
				revert InvalidIPFSURI();
			}
			cid[i] = ch;
		}
		return string(cid);
	}

	function _exists(uint256 tokenId) internal view returns (bool) {
		return _ownerOf(tokenId) != address(0);
	}
}