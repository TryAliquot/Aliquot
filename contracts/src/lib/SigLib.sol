// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title SigLib
/// @notice ECDSA first, then ERC-1271. OpenZeppelin's SignatureChecker uses ERC-1271 alone whenever the signer has
/// code, which rejects an EIP-7702 delegated EOA's own signature if its delegate does not implement ERC-1271.
/// Trying ECDSA first only accepts signatures from an address whose private key exists (a plain or delegated EOA);
/// no ECDSA signature can recover to a contract wallet's address, so contract wallets are still verified by ERC-1271.
library SigLib {
    function isValidNow(address signer, bytes32 digest, bytes memory sig) internal view returns (bool) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, sig);
        if (err == ECDSA.RecoverError.NoError && recovered == signer) return true;
        return SignatureChecker.isValidERC1271SignatureNow(signer, digest, sig);
    }
}
