// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ITagAdapter} from "../interfaces/ITagAdapter.sol";
import {IShadowRegistry} from "../interfaces/external/IExternal.sol";

/// @title ShadowTagAdapter
/// @notice Read-only adapter for the `.hl` shadow registry on Elysium. node = the ERC-137 namehash of `name.hl`.
/// @dev Reads getShadow only, in one call. Never reverts: any failed or malformed read returns an empty state.
contract ShadowTagAdapter is ITagAdapter {
    bytes32 public constant registryId = keccak256("hl-shadow");
    address public immutable registry;

    error RegistryNotAContract(address registry);

    constructor(address registry_) {
        if (registry_.code.length == 0) revert RegistryNotAContract(registry_);
        registry = registry_;
    }

    function resolve(bytes32 node) external view returns (TagState memory s) {
        (bool ok, bytes memory ret) = registry.staticcall(abi.encodeCall(IShadowRegistry.getShadow, (uint256(node))));
        if (!ok || ret.length < 192) {
            s.freshness = type(uint64).max;
            return s;
        }
        (uint256 owner, uint256 lastSyncSeq, uint256 exists, uint256 expiry,, uint256 sourceTimestamp) =
            abi.decode(ret, (uint256, uint256, uint256, uint256, uint256, uint256));
        if (owner > type(uint160).max || expiry > type(uint64).max || sourceTimestamp > type(uint64).max) {
            s.freshness = type(uint64).max;
            return s;
        }
        s.materialized = lastSyncSeq != 0;
        s.expiry = uint64(expiry);
        s.active = exists != 0 && block.timestamp < expiry;
        s.owner = s.active ? address(uint160(owner)) : address(0);
        if (s.owner == address(0)) s.active = false;
        if (!s.materialized) {
            s.freshness = type(uint64).max;
        } else if (block.timestamp > sourceTimestamp) {
            s.freshness = uint64(block.timestamp - sourceTimestamp);
        }
    }
}
