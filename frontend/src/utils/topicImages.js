import blueMountainIcon from '../assets/Blue Mountain Icon Duo.png';
import mountainIcon from '../assets/mountain.png';
import greenWalletIcon from '../assets/Minimal Green Wallet and Growth Icons.png';
import salesIcon from '../assets/sales.png';
import coinsIcon from '../assets/Coins and Wallet Icons.png';
import expenseIcon from '../assets/expense.png';
import rupeeHandIcon from '../assets/Rupee Hand and Check Icons.png';
import moneyReceivedIcon from '../assets/money recevied.png';
import pinkSendIcon from '../assets/Pink Send and Payment Icons (1).png';
import moneyPaidIcon from '../assets/money paid.png';
import purchaseIcon from '../assets/purchase.png';
import deliveryIcon from '../assets/Delivery and Shopping Icons.png';

/**
 * The pictures of the six main kinds of entry, used across the app (the sidebar keeps its own line icons).
 * image: the round icon; sideImage: the second picture on the right of a summary card.
 * The pictures have a wide empty margin: crop shows only the drawing itself.
 */
export const TOPIC_IMAGES = {
  boulder: {
    image: { src: blueMountainIcon, crop: { width: '144%', left: '-23.8%', top: '-22.2%' } },
    sideImage: { src: mountainIcon, crop: { width: '119.9%', left: '-10.3%', top: '-43.2%' } },
  },
  sales: {
    image: { src: greenWalletIcon, crop: { width: '206%', left: '-65.1%', top: '-44.9%' } },
    sideImage: { src: salesIcon, crop: { width: '148%', left: '9.8%', top: '-56%' } },
  },
  expense: {
    image: { src: coinsIcon, crop: { width: '148.2%', left: '-23.2%', top: '-18.7%' } },
    sideImage: { src: expenseIcon, crop: { width: '105.4%', left: '9.8%', top: '-22.1%' } },
  },
  received: {
    image: { src: rupeeHandIcon, crop: { width: '157.2%', left: '-25.9%', top: '-20.7%' } },
    sideImage: { src: moneyReceivedIcon, crop: { width: '102%', left: '13.6%', top: '-17.5%' } },
  },
  paid: {
    image: { src: pinkSendIcon, crop: { width: '154.7%', left: '-23.6%', top: '-19.7%' } },
    sideImage: { src: moneyPaidIcon, crop: { width: '133.2%', left: '-11.2%', top: '-47.6%' } },
  },
  purchase: {
    image: { src: purchaseIcon, crop: { width: '144.8%', left: '-24.2%', top: '-18.8%' } },
    sideImage: { src: deliveryIcon, crop: { width: '94.8%', left: '19.9%', top: '-13.9%' } },
  },
};
