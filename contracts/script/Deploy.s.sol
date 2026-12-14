// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {AssetAllowlist} from "../src/AssetAllowlist.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {MixRegistry} from "../src/MixRegistry.sol";
import {TagBinding} from "../src/TagBinding.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {TagRouter} from "../src/TagRouter.sol";
import {NativeTagAdapter} from "../src/adapters/NativeTagAdapter.sol";
import {ShadowTagAdapter} from "../src/adapters/ShadowTagAdapter.sol";
import {ITagAdapter} from "../src/interfaces/ITagAdapter.sol";
import {IPriceGuard} from "../src/interfaces/IPriceGuard.sol";
import {ElysiumAddresses as A} from "./Config.sol";

/// @notice Deploys Aliquot v1.0 to Elysium. NOT RUN: nothing is deployed yet (see deployments/README.md).
/// The governor must be a Safe (code at the address). Every add or raise then waits ADD_DELAY (48 h).
/// Usage (by the team, with a hardware wallet): forge script script/Deploy.s.sol --rpc-url ely --ledger --broadcast
contract Deploy is Script {
    error GovernorNotAContract(address governor);
    error WrongChain(uint256 chainId);

    function run() external {
        if (block.chainid != A.CHAIN_ID) revert WrongChain(block.chainid);
        address governor = vm.envAddress("ALIQUOT_GOVERNOR_SAFE");
        if (governor.code.length == 0) revert GovernorNotAContract(governor);

        vm.startBroadcast();
        AssetAllowlist allowlist = new AssetAllowlist(governor, A.USDC, A.WHYPE, A.ADD_DELAY);
        FeeVault feeVault = new FeeVault(governor, A.ADD_DELAY);
        MixRegistry mixes = new MixRegistry(address(allowlist));

        bytes32[] memory ids = new bytes32[](2);
        ids[0] = keccak256("ely");
        ids[1] = keccak256("hl-shadow");
        ITagAdapter[] memory ads = new ITagAdapter[](2);
        ads[0] = new NativeTagAdapter(A.ELY_NAMES);
        ads[1] = new ShadowTagAdapter(A.HL_SHADOW);
        uint64[] memory ages = new uint64[](2);
        ages[1] = 1 days; // PROPOSED: a shadow older than a day is too stale to bind or pay
        TagBinding binding = new TagBinding(governor, A.ADD_DELAY, ids, ads, ages);

        (bytes32[] memory rids, IPriceGuard.Route[] memory routes) = A.routes();
        PriceGuard guard = new PriceGuard(
            address(allowlist),
            governor,
            A.V4_STATE_VIEW,
            A.TWAP_WINDOW,
            A.AGREE_BAND_BPS,
            rids,
            routes,
            A.RATIO_HI_HARD_CAP
        );
        TagRouter router = new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            A.PERMIT2,
            address(0),
            address(0),
            A.LEG_GAS_BUDGET
        );
        vm.stopBroadcast();

        console2.log("AssetAllowlist", address(allowlist));
        console2.log("FeeVault", address(feeVault));
        console2.log("MixRegistry", address(mixes));
        console2.log("TagBinding", address(binding));
        console2.log("PriceGuard", address(guard));
        console2.log("TagRouter", address(router));
    }
}
