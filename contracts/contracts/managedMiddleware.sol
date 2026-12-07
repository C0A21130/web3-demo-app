// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Middleware} from "./middleware.sol";

/// @notice Records requests and protects DApps-managed CID references.
/// Application scheduling and IPFS observations are handled by the browser.
contract ManagedMiddleware is Middleware {
    enum Operation { Create, Update, Delete }
    enum Phase { None, Prepared, Cleanup, Complete, Aborted, Verifying }
    enum CleanupState { None, Reserved, Sent, Settled }

    struct Request {
        address actor;
        address recipient;
        uint256 tokenId;
        uint256 version;
        Operation operation;
        Phase phase;
        string metadataCID;
        string imageCID;
        bool committed;
        bool uploadStarted;
        CleanupState metadataCleanup;
        CleanupState imageCleanup;
        uint256 epoch;
        bool repairPending;
        bytes32 repairAttempt;
    }

    mapping(bytes32 => Request) private _requests;
    mapping(uint256 => bytes32) public activeRequestByToken;
    mapping(uint256 => uint256) public fencingEpoch;
    mapping(address => bytes32[]) private _activeRequests;
    mapping(bytes32 => uint256) private _activeIndex;
    mapping(string => uint256) public pendingCIDReferences;
    mapping(string => bytes32) public cidCleanupLock;
    mapping(bytes32 => uint256) public updateTargetVersion;
    bytes32 public immutable ipfsScope;

    error InvalidRequest();
    error Busy();
    error UseManagedRequest();
    error UnsupportedCID();

    event RequestPrepared(bytes32 indexed requestId, address indexed actor, uint256 indexed tokenId);
    event RequestChanged(bytes32 indexed requestId, Phase phase);
    event CleanupChanged(bytes32 indexed requestId, string cid, CleanupState state);

    constructor(string memory name_, string memory symbol_, bytes32 scope) Middleware(name_, symbol_) {
        if (scope == bytes32(0)) revert InvalidRequest();
        ipfsScope = scope;
    }

    function protocolRevision() external pure returns (uint256) {
        return 6;
    }

    function getRequest(bytes32 id) external view returns (Request memory) {
        return _requests[id];
    }

    function activeRequest(address actor) external view returns (bytes32) {
        bytes32[] storage ids = _activeRequests[actor];
        return ids.length == 0 ? bytes32(0) : ids[0];
    }

    function getActiveRequests(address actor) external view returns (bytes32[] memory) {
        return _activeRequests[actor];
    }

    function prepare(
        bytes32 id, Operation operation, uint256 tokenId, uint256 version,
        address recipient, string calldata metadataCID, string calldata imageCID
    ) external {
        if (operation == Operation.Update && version == type(uint256).max) revert InvalidRequest();
        uint256 requestedVersion = operation == Operation.Update ? version + 1 : version;
        _prepare(id, operation, tokenId, requestedVersion, recipient, metadataCID, imageCID);
    }

    function prepareUpdate(
        bytes32 id, uint256 tokenId, uint256 /* version */, uint256 targetVersion,
        string calldata metadataCID, string calldata imageCID
    ) external {
        _prepare(id, Operation.Update, tokenId, targetVersion, address(0), metadataCID, imageCID);
    }

    function _prepare(
        bytes32 id, Operation operation, uint256 tokenId, uint256 requestedVersion,
        address recipient, string calldata metadataCID, string calldata imageCID
    ) private {
        if (id == bytes32(0) || _requests[id].phase != Phase.None) revert InvalidRequest();
        (address owner, uint256 currentVersion, bool deleted) = this.getManagedState(tokenId);
        if (deleted || (operation == Operation.Update ? requestedVersion <= currentVersion : requestedVersion != currentVersion)) {
            revert InvalidRequest();
        }
        if (operation == Operation.Create) {
            if (owner != address(0) || recipient == address(0)) revert InvalidRequest();
        } else if (owner != msg.sender) revert InvalidRequest();
        if (activeRequestByToken[tokenId] != bytes32(0)) revert Busy();

        Request storage item = _requests[id];
        activeRequestByToken[tokenId] = id;
        item.epoch = ++fencingEpoch[tokenId];
        item.actor = msg.sender;
        item.recipient = recipient;
        item.tokenId = tokenId;
        item.version = currentVersion;
        if (operation == Operation.Update) updateTargetVersion[id] = requestedVersion;
        item.operation = operation;
        item.phase = Phase.Prepared;
        if (operation == Operation.Delete) {
            item.metadataCID = getLatestCIDForRequest(tokenId);
            item.imageCID = _latestImageCID[tokenId];
        } else {
            _reserveCID(metadataCID);
            if (!_equal(metadataCID, imageCID)) _reserveCID(imageCID);
            item.metadataCID = metadataCID;
            item.imageCID = imageCID;
        }
        _activeIndex[id] = _activeRequests[msg.sender].length;
        _activeRequests[msg.sender].push(id);
        emit RequestPrepared(id, msg.sender, tokenId);
    }

    function markUploadStarted(bytes32 id, bytes32 attempt) external {
        Request storage item = _owned(id, Phase.Prepared);
        if (item.operation == Operation.Delete || item.uploadStarted || attempt == bytes32(0)) revert InvalidRequest();
        item.uploadStarted = true;
    }

    function commit(bytes32 id) external {
        Request storage item = _owned(id, Phase.Prepared);
        if (item.operation != Operation.Delete && !item.uploadStarted) revert InvalidRequest();
        // Update state before safeMint can invoke a receiver hook.
        item.committed = true;
        item.phase = Phase.Cleanup;
        if (item.operation == Operation.Delete) {
            super.deleteNFT(item.tokenId, item.version);
        } else {
            string memory uri = string.concat("ipfs://", item.metadataCID);
            string memory image = string.concat("ipfs://", item.imageCID);
            if (item.operation == Operation.Create) {
                super.safeMint(item.tokenId, item.recipient, uri, image);
            } else {
                (address owner, uint256 version, bool deleted) = this.getManagedState(item.tokenId);
                require(owner == msg.sender, "Middleware: caller is not the owner");
                uint256 targetVersion = updateTargetVersion[id];
                if (deleted || targetVersion <= version) revert InvalidRequest();
                _updateTokenURIInternal(item.tokenId, uri, image, targetVersion);
            }
            item.phase = Phase.Verifying;
        }
        emit RequestChanged(id, item.phase);
    }

    function confirmCommit(bytes32 id) external {
        Request storage item = _owned(id, Phase.Verifying);
        if (item.repairPending) revert Busy();
        _releaseCIDReservations(item);
        _finish(id, item);
    }

    function markRepairStarted(bytes32 id, bytes32 attempt) external {
        Request storage item = _owned(id, Phase.Verifying);
        if (attempt == bytes32(0)) revert InvalidRequest();
        if (item.repairPending) revert Busy();
        item.repairPending = true;
        item.repairAttempt = attempt;
    }

    function confirmRepair(bytes32 id, bytes32 attempt) external {
        Request storage item = _owned(id, Phase.Verifying);
        if (!item.repairPending || item.repairAttempt != attempt) revert InvalidRequest();
        item.repairPending = false;
    }

    function abort(bytes32 id) external {
        Request storage item = _owned(id, Phase.Prepared);
        _abort(id, item);
    }

    function abortUnstarted(bytes32 id) external {
        Request storage item = _owned(id, Phase.Prepared);
        if (item.uploadStarted) revert InvalidRequest();
        _abort(id, item);
    }

    function _abort(bytes32 id, Request storage item) private {
        if (item.operation == Operation.Delete) {
            _finish(id, item);
            return;
        }
        _releaseCIDReservations(item);
        item.phase = Phase.Cleanup;
        emit RequestChanged(id, item.phase);
    }

    function reserveCleanup(bytes32 id, bool image) external {
        Request storage item = _owned(id, Phase.Cleanup);
        if (_cleanupState(item, image) != CleanupState.None) revert InvalidRequest();
        string memory cid = _cleanupCID(item, image);
        (uint256 active, uint256 retained) = getCIDReferences(cid);
        if (active != 0 || retained != 0) {
            _settle(id, item, image);
            return;
        }
        if (pendingCIDReferences[cid] != 0 || cidCleanupLock[cid] != bytes32(0)) revert Busy();
        cidCleanupLock[cid] = id;
        _setCleanupState(item, image, CleanupState.Reserved);
        emit CleanupChanged(id, cid, CleanupState.Reserved);
    }

    /// @notice Persists the point after which an unresolved pin.rm must retain its reservation.
    function markCleanupSent(bytes32 id, bool image, bytes32 attempt) external {
        Request storage item = _owned(id, Phase.Cleanup);
        if (_cleanupState(item, image) != CleanupState.Reserved || attempt == bytes32(0)) revert InvalidRequest();
        _setCleanupState(item, image, CleanupState.Sent);
        emit CleanupChanged(id, _cleanupCID(item, image), CleanupState.Sent);
    }

    /// @notice The client calls this after observing absence without issuing pin.rm, or after
    /// acknowledging pin.rm and verifying absence. Uncertain removals keep the lock.
    function confirmCleanupUnsent(bytes32 id, bool image) external {
        Request storage item = _owned(id, Phase.Cleanup);
        if (_cleanupState(item, image) != CleanupState.Reserved) revert InvalidRequest();
        _confirmCleanup(id, item, image);
    }

    function confirmCleanup(bytes32 id, bool image) external {
        Request storage item = _owned(id, Phase.Cleanup);
        if (_cleanupState(item, image) != CleanupState.Sent) revert InvalidRequest();
        _confirmCleanup(id, item, image);
    }

    function _confirmCleanup(bytes32 id, Request storage item, bool image) private {
        string memory cid = _cleanupCID(item, image);
        (uint256 active, uint256 retained) = getCIDReferences(cid);
        if (cidCleanupLock[cid] != id || active != 0 || retained != 0 || pendingCIDReferences[cid] != 0) revert Busy();
        delete cidCleanupLock[cid];
        _settle(id, item, image);
    }

    function safeMint(uint256, address, string memory, string memory) public pure override returns (uint256) {
        revert UseManagedRequest();
    }

    function updateTokenURI(uint256, string memory, string memory, uint256) public pure override {
        revert UseManagedRequest();
    }

    function deleteNFT(uint256, uint256) public pure override {
        revert UseManagedRequest();
    }

    function batchUpdateTokenURIs(uint256[] memory, string[] memory, string[] memory, uint256[] memory) public pure override {
        revert UseManagedRequest();
    }

    function getLatestCIDForRequest(uint256 tokenId) private view returns (string memory) {
        return this.getLatestCID(tokenId);
    }

    function _owned(bytes32 id, Phase phase) private view returns (Request storage item) {
        item = _requests[id];
        if (item.actor != msg.sender || item.phase != phase
            || activeRequestByToken[item.tokenId] != id || fencingEpoch[item.tokenId] != item.epoch) {
            revert InvalidRequest();
        }
    }

    function _reserveCID(string memory cid) private {
        bytes memory text = bytes(cid);
        if (text.length < 2 || text[0] != "b") revert UnsupportedCID();
        for (uint256 i = 1; i < text.length; i++) {
            bytes1 c = text[i];
            if (!(c >= "a" && c <= "z") && !(c >= "2" && c <= "7")) revert UnsupportedCID();
        }
        if (cidCleanupLock[cid] != bytes32(0)) revert Busy();
        ++pendingCIDReferences[cid];
    }

    function _releaseCIDReservations(Request storage item) private {
        --pendingCIDReferences[item.metadataCID];
        if (!_equal(item.metadataCID, item.imageCID)) --pendingCIDReferences[item.imageCID];
    }

    function _finish(bytes32 id, Request storage item) private {
        delete activeRequestByToken[item.tokenId];
        item.phase = item.committed ? Phase.Complete : Phase.Aborted;
        bytes32[] storage ids = _activeRequests[item.actor];
        uint256 index = _activeIndex[id];
        uint256 last = ids.length - 1;
        if (index != last) {
            bytes32 replacement = ids[last];
            ids[index] = replacement;
            _activeIndex[replacement] = index;
        }
        ids.pop();
        delete _activeIndex[id];
        emit RequestChanged(id, item.phase);
    }

    function _settle(bytes32 id, Request storage item, bool image) private {
        string memory cid = _cleanupCID(item, image);
        _setCleanupState(item, image, CleanupState.Settled);
        if (_equal(item.metadataCID, item.imageCID)) item.imageCleanup = CleanupState.Settled;
        emit CleanupChanged(id, cid, CleanupState.Settled);
        if (item.metadataCleanup == CleanupState.Settled && item.imageCleanup == CleanupState.Settled) _finish(id, item);
    }

    function _cleanupState(Request storage item, bool image) private view returns (CleanupState) {
        return image ? item.imageCleanup : item.metadataCleanup;
    }

    function _setCleanupState(Request storage item, bool image, CleanupState value) private {
        if (image) item.imageCleanup = value;
        else item.metadataCleanup = value;
    }

    function _cleanupCID(Request storage item, bool image) private view returns (string memory) {
        if (image && _equal(item.metadataCID, item.imageCID)) revert InvalidRequest();
        return image ? item.imageCID : item.metadataCID;
    }

    function _equal(string memory first, string memory second) private pure returns (bool) {
        return keccak256(bytes(first)) == keccak256(bytes(second));
    }
}
