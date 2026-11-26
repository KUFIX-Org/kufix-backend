export const demoSeed = {
  password: 'Demo123!',
  users: [
    {
      email: 'customer@kufix.test',
      name: 'Demo Customer',
      phone: '+234 800 100 0100',
      location: 'Wuse 2, Abuja',
      role: 'customer',
    },
    {
      email: 'provider@kufix.test',
      name: 'Demo Provider',
      phone: '+234 800 100 0200',
      location: 'Jabi, Abuja',
      role: 'provider',
      category: 'Electrical',
      bio: 'Demonstration provider profile for local testing.',
      area: 'Wuse, Jabi, Utako',
      experience: 'Demo experience',
    },
    {
      email: 'admin@kufix.test',
      name: 'Demo Administrator',
      phone: '+234 800 100 0300',
      location: 'Abuja, Federal Capital Territory',
      role: 'admin',
    },
  ],
};
