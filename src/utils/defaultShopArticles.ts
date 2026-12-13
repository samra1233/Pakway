import { AdminShopArticleItem } from '../types/index.ts';

import lahoreBoutiqueImg from '../assets/images/lahore_liberty_boutique_1793836094525.jpg';
import sialkotCricketImg from '../assets/images/sialkot_cricket_workshop_1793836094696.jpg';
import peshawarChappalImg from '../assets/images/peshawar_chappal_shop_1793836095088.jpg';
import multanPotteryImg from '../assets/images/multan_pottery_gallery_1793836098085.jpg';
import lahoreDryfruitImg from '../assets/images/lahore_dryfruit_emporium_1793836097797.jpg';
import karachiMenswearImg from '../assets/images/karachi_bridal_menswear_1793836098132.jpg';

export const SHOP_ARTICLE_PRESET_IMAGES: { label: string; url: string }[] = [
  { label: 'Bridal & Lawn Boutique', url: lahoreBoutiqueImg },
  { label: 'Cricket & Leather Goods', url: sialkotCricketImg },
  { label: 'Festive Menswear & Shawls', url: karachiMenswearImg },
  { label: 'Handcrafted Khussa & Footwear', url: peshawarChappalImg },
  { label: 'Traditional Crafts & Decor', url: multanPotteryImg },
  { label: 'Organic Dry Fruits & Spices', url: lahoreDryfruitImg },
];

export const INITIAL_ADMIN_SHOP_ARTICLES: AdminShopArticleItem[] = [
  {
    id: 'art-101',
    shopName: '3-Piece Luxury Embroidered Lawn & Bridal Suit',
    articleName: 'Article #PK-101 · Hand-Embellished Zardozi & Custom Tailoring',
    category: 'Luxury Lawn & Bridal Couture',
    description:
      'Original 3-piece unstitched and bridal collection with hand-embellished zardozi work, pure chiffon dupatta, and bespoke master tailoring.',
    city: 'Lahore',
    pricePKR: 'From Rs 8,500',
    priceUSD: '~$30 / £24',
    rating: '4.9',
    imageUrl: lahoreBoutiqueImg,
    createdAt: 'Listed by Admin',
  },
  {
    id: 'art-204',
    shopName: 'Grade-1 English Willow Pro Cricket Bat & Leather Kit',
    articleName: 'Article #PK-204 · Hand-Pressed Cleft · Full-Grain Leather',
    category: 'Pro Sports & Leather Goods',
    description:
      'Authentic Grade-1 English Willow cricket bats with balanced pickup alongside handcrafted full-grain leather travel duffels.',
    city: 'Lahore',
    pricePKR: 'From Rs 12,000',
    priceUSD: '~$43 / £34',
    rating: '5.0',
    imageUrl: sialkotCricketImg,
    createdAt: 'Listed by Admin',
  },
  {
    id: 'art-309',
    shopName: 'Hand-Loomed Kashmiri Pashmina Shawl & Raw Silk Sherwani',
    articleName: 'Article #PK-309 · 100% Pure Kani Pashmina & Custom Fit',
    category: 'Festive Menswear & Pashmina',
    description:
      'Hand-loomed Kashmiri shawls, raw silk kurtas, and custom-fitted festive sherwanis crafted with fine needlework.',
    city: 'Lahore',
    pricePKR: 'From Rs 9,500',
    priceUSD: '~$34 / £27',
    rating: '4.9',
    imageUrl: karachiMenswearImg,
    createdAt: 'Listed by Admin',
  },
  {
    id: 'art-412',
    shopName: 'Hand-Embroidered Dabka Tilla Bridal Khussa & Leather Chappal',
    articleName: 'Article #PK-412 · Double-Cushioned Sole · All EU/UK Sizes',
    category: 'Handcrafted Khussa & Footwear',
    description:
      'Authentic hand-embroidered dabka tilla bridal khussas and pure cowhide leather traditional footwear with cushioned insoles.',
    city: 'Lahore',
    pricePKR: 'From Rs 6,500',
    priceUSD: '~$23 / £18',
    rating: '4.9',
    imageUrl: peshawarChappalImg,
    createdAt: 'Listed by Admin',
  },
  {
    id: 'art-518',
    shopName: 'Engraved Heritage Brassware & Handcrafted Rosewood Decor Set',
    articleName: 'Article #PK-518 · Export Foam-Crated · Artisan Carved',
    category: 'Heritage Brassware & Home Decor',
    description:
      'Hand-engraved brassware, Multani blue art pieces, and inlaid rosewood decor foam-crated for safe international air delivery.',
    city: 'Lahore',
    pricePKR: 'From Rs 4,500',
    priceUSD: '~$16 / £12',
    rating: '4.8',
    imageUrl: multanPotteryImg,
    createdAt: 'Listed by Admin',
  },
  {
    id: 'art-625',
    shopName: 'Vacuum-Sealed Roasted Chilgoza Pine Nuts & Sidr Honey Box',
    articleName: 'Article #PK-625 · Export Grade A+ · 1kg / 2kg Gift Pack',
    category: 'Organic Dry Fruits & Spices',
    description:
      'Vacuum-sealed roasted pine nuts (Chilgoza), organic cold-extracted Sidr honey, pure saffron, and export-sealed gift boxes.',
    city: 'Lahore',
    pricePKR: 'From Rs 3,500',
    priceUSD: '~$12 / £10',
    rating: '4.9',
    imageUrl: lahoreDryfruitImg,
    createdAt: 'Listed by Admin',
  },
];
