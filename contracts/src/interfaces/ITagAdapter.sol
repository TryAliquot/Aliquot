// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ITagAdapter
/// @notice One adapter per public registry. Read-only. Aliquot never mints or re-registers a name.
interface ITagAdapter {
    struct TagState {
        address owner; // zero if absent, unsynced or expired
        uint64 expiry; // unix seconds; 0 if unknown
        bool active; // unexpired at block.timestamp and not in a grace period
        bool materialized; // shadow: a snapshot exists; native: the name was registered at least once
        uint64 freshness; // seconds since the registry's source timestamp; 0 for a native registry
    }

    function registryId() external view returns (bytes32);
    function registry() external view returns (address);
    /// @dev Never reverts.
    function resolve(bytes32 node) external view returns (TagState memory);
}
