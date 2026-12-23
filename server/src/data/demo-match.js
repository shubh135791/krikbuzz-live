function playingEleven(teamId, names) {
  return names.map((name, index) => ({ id: `${teamId}-${index + 1}`, name }))
}

export const demoMatchOptions = {
  maxOvers: 20,
  teams: [
    {
      id: 'falcons',
      name: 'Vindhya Falcons',
      players: playingEleven('falcons', [
        'Arin Deshmukh', 'Dev Rathore', 'Neel Saran', 'Rohan Pal', 'Ishan Mistry',
        'Kabir Solanki', 'Samar Taneja', 'Viren Kale', 'Jay Mehta', 'Nakul Joshi', 'Avi Kanade',
      ]),
    },
    {
      id: 'tides',
      name: 'Konkan Tides',
      players: playingEleven('tides', [
        'Ayaan Naik', 'Reyan Patil', 'Rishan Sawant', 'Mihir Prabhu', 'Sahil Gawas',
        'Rudra Kamat', 'Navin Rao', 'Kunal Salvi', 'Vihaan More', 'Keshav Rane', 'Yash Dalvi',
      ]),
    },
  ],
}
