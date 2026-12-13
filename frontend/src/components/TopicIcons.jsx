import { TOPIC_IMAGES } from '../utils/topicImages';

/** A topic's round picture; className sets its size. */
export function RoundImage({ image, className = '' }) {
  return (
    <span className={`relative block shrink-0 overflow-hidden rounded-full ${className}`}>
      <img src={image.src} alt="" className="absolute h-auto max-w-none" style={image.crop} />
    </span>
  );
}

/**
 * The second picture, on the right of a summary card (the card must be `relative @container`).
 * Its white background is blended into the card, in the dark look too. Phones: top corner. Larger screens follow the
 * card's own width: beside the label when it is narrow, hidden when there is no room, full size when it is wide.
 */
export function SideImage({ image }) {
  return (
    <span className="absolute right-2 top-2 block aspect-[688/481] w-9 overflow-hidden mix-blend-multiply md:hidden md:@[12rem]:right-1.5 md:@[12rem]:top-10 md:@[12rem]:block md:@[12rem]:w-6 md:@[17rem]:right-3.5 md:@[17rem]:top-6 md:@[17rem]:w-12 [html.dark_&]:mix-blend-screen">
      <img src={image.src} alt="" className="absolute h-auto max-w-none brightness-105 [html.dark_&]:hue-rotate-180 [html.dark_&]:invert" style={image.crop} />
    </span>
  );
}

/**
 * Stands in for a line icon (same size / className props) and takes the same space in the layout. The picture is drawn
 * half as big again, as its symbol sits inside a circle.
 */
function TopicIcon({ topic, size, className = '' }) {
  return (
    <span aria-hidden="true" className={`relative inline-block shrink-0 ${className}`} style={size ? { width: size, height: size } : undefined}>
      <RoundImage image={TOPIC_IMAGES[topic].image} className="!absolute -inset-1/4" />
    </span>
  );
}

export const BoulderIcon = (props) => <TopicIcon topic="boulder" {...props} />;
export const SalesIcon = (props) => <TopicIcon topic="sales" {...props} />;
export const ExpenseIcon = (props) => <TopicIcon topic="expense" {...props} />;
export const ReceivedIcon = (props) => <TopicIcon topic="received" {...props} />;
export const PaidIcon = (props) => <TopicIcon topic="paid" {...props} />;
export const PurchaseIcon = (props) => <TopicIcon topic="purchase" {...props} />;
